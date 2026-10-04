package httpapi

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/gin-gonic/gin"
	"golang.org/x/sync/singleflight"
)

// ---- In-memory manifest cache ----
// Prevents excessive GitHub API calls when many desktop clients poll for updates.
// Each Cloud Run instance maintains its own cache; with a 5-minute TTL the worst
// case is 8 instances × 12 refreshes/hour = 96 GitHub API calls/hour (limit: 5,000).

type manifestCacheEntry struct {
	content   string
	fetchedAt time.Time
}

var (
	manifestCache    = map[string]manifestCacheEntry{}
	manifestCacheMu  sync.Mutex
	manifestCacheTTL = 5 * time.Minute

	// singleflight ensures that concurrent cache misses for the same key only
	// trigger a single GitHub API call (prevents thundering herd).
	manifestSFGroup singleflight.Group
)

// getManifestCache returns the cached manifest for key if it exists and has not expired.
// Expired entries are deleted to prevent unbounded map growth.
func getManifestCache(key string) (string, bool) {
	manifestCacheMu.Lock()
	defer manifestCacheMu.Unlock()
	entry, ok := manifestCache[key]
	if !ok {
		return "", false
	}
	if time.Since(entry.fetchedAt) > manifestCacheTTL {
		delete(manifestCache, key)
		return "", false
	}
	return entry.content, true
}

// setManifestCache stores a manifest in the cache with the current timestamp.
func setManifestCache(key, content string) {
	manifestCacheMu.Lock()
	defer manifestCacheMu.Unlock()
	manifestCache[key] = manifestCacheEntry{
		content:   content,
		fetchedAt: time.Now(),
	}
}

// clearManifestCache removes all entries (used in tests).
func clearManifestCache() {
	manifestCacheMu.Lock()
	defer manifestCacheMu.Unlock()
	manifestCache = map[string]manifestCacheEntry{}
}

// validChannels is the set of allowed update channels.  Requests with any
// other value are rejected early to prevent cache-key pollution (see
// getDesktopUpdateManifest) and unnecessary GitHub API calls.
var validChannels = map[string]bool{"dev": true, "test": true, "prod": true}

// isValidChannel returns true if the channel is one of the known values.
func isValidChannel(ch string) bool { return validChannels[ch] }

// httpError wraps an error with an HTTP status code so the handler can return
// the appropriate status to the client.
type httpError struct {
	status int
	msg    string
}

func (e *httpError) Error() string { return e.msg }

// minimal shapes for GitHub API responses we care about
type ghRelease struct {
	TagName     string        `json:"tag_name"`
	Draft       bool          `json:"draft"`
	PublishedAt string        `json:"published_at"`
	Body        string        `json:"body"`
	Assets      []ghAssetInfo `json:"assets"`
}

type ghAssetInfo struct {
	ID                 int64  `json:"id"`
	Name               string `json:"name"`
	Size               int64  `json:"size"`
	BrowserDownloadURL string `json:"browser_download_url"`
}

type manifestFileEntry struct {
	url    string
	sha512 string
	size   int64
}

func parseManifestFileEntries(manifestStr string) []manifestFileEntry {
	lines := strings.Split(manifestStr, "\n")
	var entries []manifestFileEntry
	for i := 0; i < len(lines); i++ {
		line := strings.TrimSpace(lines[i])
		if !strings.HasPrefix(line, "- url: ") {
			continue
		}
		entry := manifestFileEntry{
			url: strings.TrimSpace(strings.TrimPrefix(line, "- url: ")),
		}
		for j := i + 1; j < len(lines); j++ {
			next := strings.TrimSpace(lines[j])
			if strings.HasPrefix(next, "- url: ") {
				break
			}
			if strings.HasPrefix(next, "sha512: ") {
				entry.sha512 = strings.TrimSpace(strings.TrimPrefix(next, "sha512: "))
			}
			if strings.HasPrefix(next, "size: ") {
				fmt.Sscanf(next, "size: %d", &entry.size)
			}
		}
		entries = append(entries, entry)
	}
	return entries
}

func selectManifestAsset(manifestFilename, manifestStr, version string) (url, sha512 string, size int64, basename string) {
	entries := parseManifestFileEntries(manifestStr)

	switch manifestFilename {
	case "latest.yml":
		for _, entry := range entries {
			if strings.HasSuffix(strings.ToLower(entry.url), "-x64.exe") {
				return entry.url, entry.sha512, entry.size, path.Base(entry.url)
			}
		}
		for _, entry := range entries {
			if strings.HasSuffix(strings.ToLower(entry.url), ".exe") {
				return entry.url, entry.sha512, entry.size, path.Base(entry.url)
			}
		}
		return "", "", 0, fmt.Sprintf("Owlpost-%s-x64.exe", version)
	case "latest-linux.yml":
		for _, entry := range entries {
			if strings.HasSuffix(entry.url, "-x64.AppImage") {
				return entry.url, entry.sha512, entry.size, path.Base(entry.url)
			}
		}
		for _, entry := range entries {
			if strings.HasSuffix(entry.url, ".AppImage") {
				return entry.url, entry.sha512, entry.size, path.Base(entry.url)
			}
		}
		return "", "", 0, fmt.Sprintf("Owlpost-%s-x64.AppImage", version)
	default:
		var selURL, selSha512 string
		var selSize int64
		for _, entry := range entries {
			isZip := strings.Contains(entry.url, ".zip")
			isArm64 := strings.Contains(entry.url, "arm64")
			if isZip && isArm64 {
				return entry.url, entry.sha512, entry.size, path.Base(entry.url)
			}
			if isZip && selURL == "" {
				selURL, selSha512, selSize = entry.url, entry.sha512, entry.size
			}
			if !isZip && selURL == "" {
				selURL, selSha512, selSize = entry.url, entry.sha512, entry.size
			}
		}
		if selURL != "" {
			return selURL, selSha512, selSize, path.Base(selURL)
		}
		return "", "", 0, fmt.Sprintf("Owlpost-%s-arm64.dmg", version)
	}
}

// GET /api/releases/latest
// Returns a trimmed view of the latest release for the website to build download links
func (api *API) getLatestRelease(c *gin.Context) {
	owner := strings.TrimSpace(os.Getenv("GITHUB_OWNER"))
	repo := strings.TrimSpace(os.Getenv("GITHUB_REPO"))
	token := strings.TrimSpace(os.Getenv("GH_TOKEN"))
	deployEnv := strings.TrimSpace(os.Getenv("DEPLOY_ENV"))

	// Default to prod if not set
	if deployEnv == "" {
		deployEnv = "prod"
	}

	if owner == "" || repo == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "missing GITHUB_OWNER or GITHUB_REPO"})
		return
	}

	req, err := http.NewRequest(http.MethodGet, fmt.Sprintf("https://api.github.com/repos/%s/%s/releases", owner, repo), nil)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to build request"})
		return
	}
	if token != "" {
		req.Header.Set("Authorization", "token "+token)
	}
	req.Header.Set("Accept", "application/vnd.github+json")

	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		c.JSON(http.StatusBadGateway, gin.H{"error": "github request failed"})
		return
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		c.JSON(resp.StatusCode, gin.H{"error": "github responded with error"})
		return
	}

	var releases []ghRelease
	if err := json.NewDecoder(resp.Body).Decode(&releases); err != nil {
		c.JSON(http.StatusBadGateway, gin.H{"error": "invalid github response"})
		return
	}

	// Find the first published release matching this environment
	var gh ghRelease
	for _, release := range releases {
		if release.Draft {
			continue
		}

		// Filter by environment-specific tag pattern
		matched := false
		switch deployEnv {
		case "dev":
			matched = strings.Contains(release.TagName, "-dev")
		case "test":
			matched = strings.Contains(release.TagName, "-test")
		case "prod":
			// Prod uses clean semver tags (no suffix)
			matched = !strings.Contains(release.TagName, "-")
		}

		if matched {
			gh = release
			break
		}
	}

	if gh.TagName == "" {
		c.JSON(http.StatusNotFound, gin.H{"error": fmt.Sprintf("no published %s releases found", deployEnv)})
		return
	}

	// prepare a compact payload for the frontend
	version := strings.TrimPrefix(gh.TagName, "v")
	assets := make([]gin.H, 0, len(gh.Assets))
	for _, a := range gh.Assets {
		assets = append(assets, gin.H{"id": a.ID, "name": a.Name, "size": a.Size})
	}

	c.JSON(http.StatusOK, gin.H{
		"version": version,
		"tag":     gh.TagName,
		"assets":  assets,
	})
}

// GET /api/desktop-updates/:channel/latest.yml or latest-mac.yml
// Returns electron-updater compatible YAML manifest for desktop app updates
func (api *API) getDesktopUpdateManifest(c *gin.Context) {
	channel := c.Param("channel")
	if channel == "" {
		channel = "prod"
	}
	if !isValidChannel(channel) {
		c.String(http.StatusBadRequest, "error: invalid channel %q; use dev, test, or prod", channel)
		return
	}

	// Extract filename for cache key (e.g. "latest-mac.yml")
	filename := c.Request.URL.Path[strings.LastIndex(c.Request.URL.Path, "/")+1:]
	cacheKey := channel + "/" + filename

	// Check in-memory cache first
	if cached, ok := getManifestCache(cacheKey); ok {
		api.logger.Debug().
			Str("cache_key", cacheKey).
			Msg("Manifest cache HIT — returning cached response")
		c.Header("Content-Type", "text/yaml")
		c.Header("X-Cache", "HIT")
		c.String(http.StatusOK, cached)
		return
	}

	// Cache miss — use singleflight so only one goroutine fetches from GitHub
	// when many desktop clients poll simultaneously.
	resultIface, err, _ := manifestSFGroup.Do(cacheKey, func() (interface{}, error) {
		// Double-check: another goroutine may have populated the cache while we waited.
		if cached, ok := getManifestCache(cacheKey); ok {
			return cached, nil
		}
		return api.fetchManifestFromGitHub(channel, filename)
	})

	if err != nil {
		if he, ok := err.(*httpError); ok {
			c.String(he.status, he.msg)
		} else {
			c.String(http.StatusInternalServerError, "error: %v", err)
		}
		return
	}

	manifest := resultIface.(string)

	// Store in cache for subsequent requests (idempotent if singleflight already stored it).
	setManifestCache(cacheKey, manifest)

	c.Header("Content-Type", "text/yaml")
	c.Header("X-Cache", "MISS")
	c.String(http.StatusOK, manifest)
}

// fetchManifestFromGitHub fetches the release manifest from GitHub, parses it, and
// returns a simplified YAML string suitable for electron-updater's generic provider.
// Returns an *httpError when the caller should relay a specific HTTP status to the client.
func (api *API) fetchManifestFromGitHub(channel, filename string) (string, error) {
	owner := strings.TrimSpace(os.Getenv("GITHUB_OWNER"))
	repo := strings.TrimSpace(os.Getenv("GITHUB_REPO"))
	token := strings.TrimSpace(os.Getenv("GH_TOKEN"))
	if token == "" {
		token = strings.TrimSpace(os.Getenv("GITHUB_TOKEN"))
	}

	if owner == "" || repo == "" {
		return "", &httpError{status: http.StatusBadRequest, msg: "error: missing GITHUB_OWNER or GITHUB_REPO"}
	}

	// Map channel to environment suffix
	var envSuffix string
	switch channel {
	case "dev":
		envSuffix = "-dev"
	case "test":
		envSuffix = "-test"
	case "prod":
		envSuffix = ""
	default:
		envSuffix = ""
	}

	// Fetch releases from GitHub
	req, _ := http.NewRequest(http.MethodGet, fmt.Sprintf("https://api.github.com/repos/%s/%s/releases", owner, repo), nil)
	if token != "" {
		req.Header.Set("Authorization", "token "+token)
	}
	req.Header.Set("Accept", "application/vnd.github+json")

	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		api.logger.Error().Err(err).Msg("github request failed")
		return "", &httpError{status: http.StatusBadGateway, msg: "error: github request failed"}
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		api.logger.Error().Int("status", resp.StatusCode).Msg("github responded with error")
		return "", &httpError{status: resp.StatusCode, msg: "error: github responded with error"}
	}

	var releases []ghRelease
	if err := json.NewDecoder(resp.Body).Decode(&releases); err != nil {
		api.logger.Error().Err(err).Msg("invalid github response")
		return "", &httpError{status: http.StatusBadGateway, msg: "error: invalid github response"}
	}

	// Find latest published release matching channel
	var latestRelease ghRelease
	for _, release := range releases {
		if release.Draft {
			continue
		}

		// Match by suffix
		matched := false
		if envSuffix == "" {
			// Prod channel: no suffix, clean semver
			matched = !strings.Contains(release.TagName, "-dev") && !strings.Contains(release.TagName, "-test")
		} else {
			matched = strings.Contains(release.TagName, envSuffix)
		}

		if matched {
			latestRelease = release
			break
		}
	}

	if latestRelease.TagName == "" {
		api.logger.Warn().
			Str("channel", channel).
			Str("envSuffix", envSuffix).
			Int("total_releases", len(releases)).
			Msg("No published releases found for channel")
		return "", &httpError{
			status: http.StatusNotFound,
			msg:    fmt.Sprintf("error: no published releases found for channel %s", channel),
		}
	}

	api.logger.Info().
		Str("channel", channel).
		Str("tag", latestRelease.TagName).
		Bool("draft", latestRelease.Draft).
		Int("asset_count", len(latestRelease.Assets)).
		Msg("Found latest release for channel")

	// Find the manifest file (latest-mac.yml, latest-linux.yml, latest.yml) in release assets
	var manifestAsset *ghAssetInfo
	for i := range latestRelease.Assets {
		a := &latestRelease.Assets[i]
		if a.Name == filename {
			manifestAsset = a
			break
		}
	}

	api.logger.Info().
		Str("looking_for", filename).
		Bool("found", manifestAsset != nil).
		Str("tag", latestRelease.TagName).
		Int("total_assets", len(latestRelease.Assets)).
		Msg("Searching for manifest in release assets")

	if manifestAsset == nil {
		api.logger.Error().
			Str("filename", filename).
			Str("tag", latestRelease.TagName).
			Int("total_assets", len(latestRelease.Assets)).
			Msg("Manifest file not found in release assets")
		return "", &httpError{
			status: http.StatusNotFound,
			msg:    fmt.Sprintf("error: manifest file %s not found in release %s", filename, latestRelease.TagName),
		}
	}

	// Manifest found - fetch it from GitHub using API
	// Use GitHub API endpoint instead of browser_download_url for private repos
	apiURL := fmt.Sprintf("https://api.github.com/repos/%s/%s/releases/assets/%d", owner, repo, manifestAsset.ID)
	api.logger.Info().
		Str("manifest_url", apiURL).
		Int64("asset_id", manifestAsset.ID).
		Str("filename", manifestAsset.Name).
		Msg("Fetching manifest content via GitHub API")

	manifestReq, _ := http.NewRequest(http.MethodGet, apiURL, nil)
	if token != "" {
		manifestReq.Header.Set("Authorization", "token "+token)
	}
	// CRITICAL: Must set Accept header to get raw asset content (not JSON metadata)
	manifestReq.Header.Set("Accept", "application/octet-stream")

	manifestResp, err := http.DefaultClient.Do(manifestReq)
	if err != nil {
		api.logger.Error().
			Err(err).
			Str("manifest_url", apiURL).
			Msg("Failed to fetch manifest from GitHub API")
		return "", &httpError{
			status: http.StatusBadGateway,
			msg:    fmt.Sprintf("error: failed to fetch manifest from GitHub: %v", err),
		}
	}
	defer manifestResp.Body.Close()

	if manifestResp.StatusCode != http.StatusOK {
		api.logger.Error().
			Int("status", manifestResp.StatusCode).
			Str("manifest_url", apiURL).
			Msg("GitHub API returned non-200 status for manifest")
		return "", &httpError{
			status: manifestResp.StatusCode,
			msg:    fmt.Sprintf("error: GitHub API returned status %d when fetching manifest", manifestResp.StatusCode),
		}
	}

	manifestContent, err := io.ReadAll(manifestResp.Body)
	if err != nil {
		api.logger.Error().
			Err(err).
			Msg("Failed to read manifest content from response")
		return "", &httpError{
			status: http.StatusInternalServerError,
			msg:    "error: failed to read manifest content",
		}
	}

	// Parse the manifest and extract the info we need
	// electron-updater's generic provider expects a simple format, not the full electron-builder format
	manifestStr := string(manifestContent)

	// Extract version and releaseDate (top-level fields)
	var version, releaseDate string
	lines := strings.Split(manifestStr, "\n")
	for _, raw := range lines {
		line := strings.TrimSpace(raw)
		if strings.HasPrefix(line, "version: ") {
			version = strings.TrimPrefix(line, "version: ")
		} else if strings.HasPrefix(line, "releaseDate: ") {
			releaseDate = strings.TrimPrefix(line, "releaseDate: ")
			releaseDate = strings.Trim(releaseDate, "'\"")
		}
	}

	_, selSha512, selSize, downloadBasename := selectManifestAsset(filename, manifestStr, version)

	downloadPath := fmt.Sprintf("/api/desktop-updates/%s/download/%s", channel, downloadBasename)

	simplifiedManifest := fmt.Sprintf("version: %s\n", version)
	simplifiedManifest += fmt.Sprintf("releaseDate: %s\n", releaseDate)
	simplifiedManifest += fmt.Sprintf("path: %s\n", downloadPath)
	if selSha512 != "" {
		simplifiedManifest += fmt.Sprintf("sha512: %s\n", selSha512)
	}
	if selSize > 0 {
		simplifiedManifest += fmt.Sprintf("size: %d\n", selSize)
	}

	api.logger.Info().
		Int("original_size", len(manifestContent)).
		Int("simplified_size", len(simplifiedManifest)).
		Str("filename", filename).
		Str("version", version).
		Str("asset", downloadBasename).
		Msg("Successfully fetched and simplified manifest")

	// Store in cache immediately so other waiters benefit.
	setManifestCache(channel+"/"+filename, simplifiedManifest)

	return simplifiedManifest, nil
}

// GET /api/desktop-updates/:channel/release-notes?tag=v0.1.83-dev
// Returns the GitHub release body for the latest release in a channel (or a specific tag).
func (api *API) getDesktopReleaseNotes(c *gin.Context) {
	channel := c.Param("channel")
	if channel == "" {
		channel = "prod"
	}
	if !isValidChannel(channel) {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid channel; use dev, test, or prod"})
		return
	}

	owner := strings.TrimSpace(os.Getenv("GITHUB_OWNER"))
	repo := strings.TrimSpace(os.Getenv("GITHUB_REPO"))
	token := strings.TrimSpace(os.Getenv("GH_TOKEN"))
	if token == "" {
		token = strings.TrimSpace(os.Getenv("GITHUB_TOKEN"))
	}
	if owner == "" || repo == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "missing GITHUB_OWNER or GITHUB_REPO"})
		return
	}

	// Map channel to environment suffix
	var envSuffix string
	switch channel {
	case "dev":
		envSuffix = "-dev"
	case "test":
		envSuffix = "-test"
	case "prod":
		envSuffix = ""
	default:
		envSuffix = ""
	}

	// Optional explicit tag (preferred when provided)
	explicitTag := strings.TrimSpace(c.Query("tag"))

	var picked ghRelease
	if explicitTag != "" {
		// Fetch single release by tag so we find it regardless of list pagination
		tagPath := url.PathEscape(explicitTag)
		req, err := http.NewRequest(http.MethodGet, fmt.Sprintf("https://api.github.com/repos/%s/%s/releases/tags/%s", owner, repo, tagPath), nil)
		if err != nil {
			api.logger.Error().Err(err).Msg("failed to build release-by-tag request")
			c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to build request"})
			return
		}
		if token != "" {
			req.Header.Set("Authorization", "token "+token)
		}
		req.Header.Set("Accept", "application/vnd.github+json")

		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			api.logger.Error().Err(err).Msg("github request failed")
			c.JSON(http.StatusBadGateway, gin.H{"error": "github request failed"})
			return
		}
		defer resp.Body.Close()

		if resp.StatusCode == http.StatusNotFound {
			c.JSON(http.StatusNotFound, gin.H{"error": "release not found"})
			return
		}
		if resp.StatusCode != http.StatusOK {
			api.logger.Error().Int("status", resp.StatusCode).Msg("github responded with error")
			c.JSON(resp.StatusCode, gin.H{"error": "github responded with error"})
			return
		}

		if err := json.NewDecoder(resp.Body).Decode(&picked); err != nil {
			api.logger.Error().Err(err).Msg("invalid github response")
			c.JSON(http.StatusBadGateway, gin.H{"error": "invalid github response"})
			return
		}
	} else {
		// No tag: list first page and pick latest release matching channel
		req, err := http.NewRequest(http.MethodGet, fmt.Sprintf("https://api.github.com/repos/%s/%s/releases", owner, repo), nil)
		if err != nil {
			api.logger.Error().Err(err).Msg("failed to build releases list request")
			c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to build request"})
			return
		}
		if token != "" {
			req.Header.Set("Authorization", "token "+token)
		}
		req.Header.Set("Accept", "application/vnd.github+json")

		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			api.logger.Error().Err(err).Msg("github request failed")
			c.JSON(http.StatusBadGateway, gin.H{"error": "github request failed"})
			return
		}
		defer resp.Body.Close()

		if resp.StatusCode != http.StatusOK {
			api.logger.Error().Int("status", resp.StatusCode).Msg("github responded with error")
			c.JSON(resp.StatusCode, gin.H{"error": "github responded with error"})
			return
		}

		var releases []ghRelease
		if err := json.NewDecoder(resp.Body).Decode(&releases); err != nil {
			api.logger.Error().Err(err).Msg("invalid github response")
			c.JSON(http.StatusBadGateway, gin.H{"error": "invalid github response"})
			return
		}

		for _, r := range releases {
			if r.Draft {
				continue
			}
			matched := false
			if envSuffix == "" {
				matched = !strings.Contains(r.TagName, "-dev") && !strings.Contains(r.TagName, "-test")
			} else {
				matched = strings.Contains(r.TagName, envSuffix)
			}
			if matched {
				picked = r
				break
			}
		}
	}

	if picked.TagName == "" {
		c.JSON(http.StatusNotFound, gin.H{"error": "release not found"})
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"tag":          picked.TagName,
		"version":      strings.TrimPrefix(picked.TagName, "v"),
		"releaseNotes": picked.Body,
	})
}

// GET /api/desktop-updates/:channel/releases?page=1&per_page=20
// Returns a paginated list of releases for the channel (dev/test/prod), filtered by tag pattern.
func (api *API) getDesktopReleasesList(c *gin.Context) {
	channel := c.Param("channel")
	if channel == "" {
		channel = "prod"
	}

	// Validate channel
	var envSuffix string
	switch channel {
	case "dev":
		envSuffix = "-dev"
	case "test":
		envSuffix = "-test"
	case "prod":
		envSuffix = ""
	default:
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid channel; use dev, test, or prod"})
		return
	}

	page, _ := strconv.Atoi(c.DefaultQuery("page", "1"))
	if page < 1 {
		page = 1
	}
	perPage, _ := strconv.Atoi(c.DefaultQuery("per_page", "20"))
	if perPage < 1 {
		perPage = 20
	}
	if perPage > 50 {
		perPage = 50
	}

	owner := strings.TrimSpace(os.Getenv("GITHUB_OWNER"))
	repo := strings.TrimSpace(os.Getenv("GITHUB_REPO"))
	token := strings.TrimSpace(os.Getenv("GH_TOKEN"))
	if token == "" {
		token = strings.TrimSpace(os.Getenv("GITHUB_TOKEN"))
	}
	if owner == "" || repo == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "missing GITHUB_OWNER or GITHUB_REPO"})
		return
	}

	url := fmt.Sprintf("https://api.github.com/repos/%s/%s/releases?page=%d&per_page=%d", owner, repo, page, perPage)
	req, err := http.NewRequest(http.MethodGet, url, nil)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to build request"})
		return
	}
	if token != "" {
		req.Header.Set("Authorization", "token "+token)
	}
	req.Header.Set("Accept", "application/vnd.github+json")

	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		api.logger.Error().Err(err).Msg("github request failed")
		c.JSON(http.StatusBadGateway, gin.H{"error": "github request failed"})
		return
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		api.logger.Error().Int("status", resp.StatusCode).Msg("github responded with error")
		c.JSON(resp.StatusCode, gin.H{"error": "github responded with error"})
		return
	}

	var ghReleases []ghRelease
	if err := json.NewDecoder(resp.Body).Decode(&ghReleases); err != nil {
		api.logger.Error().Err(err).Msg("invalid github response")
		c.JSON(http.StatusBadGateway, gin.H{"error": "invalid github response"})
		return
	}

	// Filter by channel
	matched := make([]gin.H, 0, len(ghReleases))
	for _, r := range ghReleases {
		if r.Draft {
			continue
		}
		ok := false
		if envSuffix == "" {
			ok = !strings.Contains(r.TagName, "-dev") && !strings.Contains(r.TagName, "-test")
		} else {
			ok = strings.Contains(r.TagName, envSuffix)
		}
		if ok {
			matched = append(matched, gin.H{
				"tag":         r.TagName,
				"version":     strings.TrimPrefix(r.TagName, "v"),
				"publishedAt": r.PublishedAt,
			})
		}
	}

	// Use GitHub Link header for accurate pagination (avoids incorrect hasMore when filtered results are fewer than perPage)
	linkHeader := resp.Header.Get("Link")
	hasMore := linkHeader != "" && strings.Contains(linkHeader, `rel="next"`)

	c.JSON(http.StatusOK, gin.H{
		"releases": matched,
		"hasMore":  hasMore,
	})
}

// GET /api/desktop-updates/download/*filepath
// Redirects to signed GitHub S3 URL for desktop app installer downloads
func (api *API) downloadDesktopAsset(c *gin.Context) {
	// Log immediately to confirm function is called
	api.logger.Debug().
		Str("url_path", c.Request.URL.Path).
		Str("raw_url", c.Request.URL.String()).
		Msg("downloadDesktopAsset function entered")

	// Extract filepath (includes leading slash, e.g., "/Owlpost-0.1.25-dev-arm64.dmg")
	filepath := c.Param("filepath")

	// Extract channel from URL path since we can't use :channel with *filepath in Gin
	// URL format: /api/desktop-updates/{channel}/download/{filename}
	path := c.Request.URL.Path
	var channel string
	if strings.Contains(path, "/dev/download/") {
		channel = "dev"
	} else if strings.Contains(path, "/test/download/") {
		channel = "test"
	} else if strings.Contains(path, "/prod/download/") {
		channel = "prod"
	} else {
		channel = "prod" // default fallback
	}

	// Remove leading slash from filepath to get filename
	filename := strings.TrimPrefix(filepath, "/")

	// Log what Gin extracted
	api.logger.Debug().
		Str("raw_filepath", filepath).
		Str("extracted_filename", filename).
		Str("detected_channel", channel).
		Msg("Gin extracted params")

	if filename == "" {
		api.logger.Warn().Msg("filename param is empty after trimming")
		c.JSON(http.StatusBadRequest, gin.H{"error": "missing filename"})
		return
	}

	if channel == "" {
		channel = "prod"
		api.logger.Info().Msg("channel param empty, defaulting to prod")
	}

	api.logger.Debug().
		Str("filename", filename).
		Str("channel", channel).
		Str("full_path", c.Request.URL.Path).
		Msg("downloadDesktopAsset called")

	owner := strings.TrimSpace(os.Getenv("GITHUB_OWNER"))
	repo := strings.TrimSpace(os.Getenv("GITHUB_REPO"))
	token := strings.TrimSpace(os.Getenv("GH_TOKEN"))
	if token == "" {
		token = strings.TrimSpace(os.Getenv("GITHUB_TOKEN"))
	}

	api.logger.Debug().
		Str("owner", owner).
		Str("repo", repo).
		Bool("has_token", token != "").
		Msg("github credentials check")

	if owner == "" || repo == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "missing owner/repo"})
		return
	}

	// Map channel to environment suffix
	var envSuffix string
	switch channel {
	case "dev":
		envSuffix = "-dev"
	case "test":
		envSuffix = "-test"
	case "prod":
		envSuffix = ""
	default:
		envSuffix = ""
	}

	api.logger.Debug().
		Str("channel", channel).
		Str("envSuffix", envSuffix).
		Msg("mapped channel to environment suffix")

	// Fetch releases
	req, _ := http.NewRequest(http.MethodGet, fmt.Sprintf("https://api.github.com/repos/%s/%s/releases", owner, repo), nil)
	if token != "" {
		req.Header.Set("Authorization", "token "+token)
	}
	req.Header.Set("Accept", "application/vnd.github+json")

	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		api.logger.Error().Err(err).Msg("github request failed")
		c.JSON(http.StatusBadGateway, gin.H{"error": "github request failed"})
		return
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		api.logger.Error().Int("status", resp.StatusCode).Msg("github responded with error")
		c.JSON(resp.StatusCode, gin.H{"error": "github responded with error"})
		return
	}

	var releases []ghRelease
	if err := json.NewDecoder(resp.Body).Decode(&releases); err != nil {
		c.JSON(http.StatusBadGateway, gin.H{"error": "invalid github response"})
		return
	}

	api.logger.Debug().
		Int("release_count", len(releases)).
		Msg("fetched releases from github")

	// Find asset in latest published release matching channel
	var assetID int64
	var foundRelease string
	for _, release := range releases {
		if release.Draft {
			api.logger.Debug().Str("tag", release.TagName).Msg("skipping draft release")
			continue
		}

		// Match by suffix
		matched := false
		if envSuffix == "" {
			// Prod channel: no suffix, clean semver
			matched = !strings.Contains(release.TagName, "-dev") && !strings.Contains(release.TagName, "-test")
		} else {
			matched = strings.Contains(release.TagName, envSuffix)
		}

		if !matched {
			api.logger.Debug().
				Str("tag", release.TagName).
				Str("envSuffix", envSuffix).
				Msg("release doesn't match channel filter")
			continue
		}

		api.logger.Debug().
			Str("release_tag", release.TagName).
			Int("asset_count", len(release.Assets)).
			Msg("found matching release, searching for asset")

		for _, a := range release.Assets {
			api.logger.Debug().
				Str("asset_name", a.Name).
				Str("looking_for", filename).
				Bool("match", a.Name == filename).
				Msg("comparing asset")

			if a.Name == filename {
				assetID = a.ID
				foundRelease = release.TagName
				break
			}
		}
		if assetID != 0 {
			break
		}
	}

	if assetID == 0 {
		api.logger.Error().
			Str("filename", filename).
			Str("channel", channel).
			Str("envSuffix", envSuffix).
			Msg("asset not found in any matching release")
		c.JSON(http.StatusNotFound, gin.H{"error": "asset not found"})
		return
	}

	api.logger.Info().
		Int64("asset_id", assetID).
		Str("release", foundRelease).
		Str("filename", filename).
		Msg("found asset, requesting download URL")

	// Request asset download URL
	assetURL := fmt.Sprintf("https://api.github.com/repos/%s/%s/releases/assets/%d", owner, repo, assetID)
	areq, _ := http.NewRequest(http.MethodGet, assetURL, nil)
	if token != "" {
		areq.Header.Set("Authorization", "token "+token)
	}
	areq.Header.Set("Accept", "application/octet-stream")

	client := &http.Client{
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}

	aresp, err := client.Do(areq)
	if err != nil {
		api.logger.Error().Err(err).Msg("github asset request failed")
		c.JSON(http.StatusBadGateway, gin.H{"error": "github asset request failed"})
		return
	}
	defer aresp.Body.Close()

	// Redirect to GitHub S3 signed URL
	if aresp.StatusCode == http.StatusFound || aresp.StatusCode == http.StatusTemporaryRedirect {
		loc := aresp.Header.Get("Location")
		if loc == "" {
			c.JSON(http.StatusBadGateway, gin.H{"error": "missing redirect location"})
			return
		}
		api.logger.Info().Str("redirect_url", loc).Str("filename", filename).Msg("redirecting to github signed URL")
		c.Redirect(http.StatusTemporaryRedirect, loc)
		return
	}

	// Fallback: proxy the content
	c.Header("Content-Disposition", "attachment; filename="+filename)
	c.Header("Content-Type", aresp.Header.Get("Content-Type"))
	if contentLength := aresp.Header.Get("Content-Length"); contentLength != "" {
		c.Header("Content-Length", contentLength)
	}
	c.Status(aresp.StatusCode)
	io.Copy(c.Writer, aresp.Body)
}

// GET /api/releases/download?name=FILENAME
// Streams the requested asset from a private GitHub release to the client
func (api *API) downloadReleaseAsset(c *gin.Context) {
	defer func() {
		if r := recover(); r != nil {
			api.logger.Error().Interface("panic", r).Msg("panic in downloadReleaseAsset")
			c.JSON(http.StatusInternalServerError, gin.H{"error": "internal server error"})
		}
	}()
	owner := strings.TrimSpace(os.Getenv("GITHUB_OWNER"))
	repo := strings.TrimSpace(os.Getenv("GITHUB_REPO"))
	token := strings.TrimSpace(os.Getenv("GH_TOKEN"))
	if token == "" {
		token = strings.TrimSpace(os.Getenv("GITHUB_TOKEN"))
	}
	name := strings.TrimSpace(c.Query("name"))

	// Debug logging
	api.logger.Info().
		Str("owner", owner).
		Str("repo", repo).
		Bool("has_token", token != "").
		Str("name", name).
		Msg("downloadReleaseAsset called")

	if owner == "" || repo == "" || name == "" {
		api.logger.Error().
			Str("owner", owner).
			Str("repo", repo).
			Str("name", name).
			Msg("missing required parameters")
		c.JSON(http.StatusBadRequest, gin.H{"error": "missing owner/repo/name"})
		return
	}

	// Step 1: get latest release to find asset ID by name
	deployEnv := strings.TrimSpace(os.Getenv("DEPLOY_ENV"))
	if deployEnv == "" {
		deployEnv = "prod"
	}

	req, _ := http.NewRequest(http.MethodGet, fmt.Sprintf("https://api.github.com/repos/%s/%s/releases", owner, repo), nil)
	if token != "" {
		req.Header.Set("Authorization", "token "+token)
	}
	req.Header.Set("Accept", "application/vnd.github+json")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		api.logger.Error().Err(err).Msg("github request failed")
		c.JSON(http.StatusBadGateway, gin.H{"error": "github request failed"})
		return
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		api.logger.Error().Int("status", resp.StatusCode).Msg("github responded with error")
		c.JSON(resp.StatusCode, gin.H{"error": "github responded with error"})
		return
	}
	var releases []ghRelease
	if err := json.NewDecoder(resp.Body).Decode(&releases); err != nil {
		c.JSON(http.StatusBadGateway, gin.H{"error": "invalid github response"})
		return
	}

	// Find the first published release matching this environment
	var gh ghRelease
	for _, release := range releases {
		if release.Draft {
			continue
		}

		// Filter by environment-specific tag pattern
		matched := false
		switch deployEnv {
		case "dev":
			matched = strings.Contains(release.TagName, "-dev")
		case "test":
			matched = strings.Contains(release.TagName, "-test")
		case "prod":
			// Prod uses clean semver tags (no suffix)
			matched = !strings.Contains(release.TagName, "-")
		}

		if matched {
			gh = release
			break
		}
	}

	if gh.TagName == "" {
		c.JSON(http.StatusNotFound, gin.H{"error": fmt.Sprintf("no published %s releases found", deployEnv)})
		return
	}

	var assetID int64
	for _, a := range gh.Assets {
		if a.Name == name {
			assetID = a.ID
			break
		}
	}
	if assetID == 0 {
		c.JSON(http.StatusNotFound, gin.H{"error": "asset not found in latest release"})
		return
	}

	// Step 2: request the asset with octet-stream to get redirect URL (or content)
	assetURL := fmt.Sprintf("https://api.github.com/repos/%s/%s/releases/assets/%d", owner, repo, assetID)
	areq, _ := http.NewRequest(http.MethodGet, assetURL, nil)
	if token != "" {
		areq.Header.Set("Authorization", "token "+token)
	}
	areq.Header.Set("Accept", "application/octet-stream")

	// Force GitHub to return redirect instead of streaming by not following redirects
	client := &http.Client{
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			return http.ErrUseLastResponse // Don't follow redirects, return the redirect response
		},
	}

	aresp, err := client.Do(areq)
	if err != nil {
		api.logger.Error().Err(err).Msg("github asset request failed")
		c.JSON(http.StatusBadGateway, gin.H{"error": "github asset request failed"})
		return
	}
	defer aresp.Body.Close()

	api.logger.Info().Int("status", aresp.StatusCode).Msg("github asset response")

	// GitHub returns a redirect to the actual download URL (signed S3 URL)
	if aresp.StatusCode == http.StatusFound || aresp.StatusCode == http.StatusTemporaryRedirect {
		loc := aresp.Header.Get("Location")
		if loc == "" {
			api.logger.Error().Msg("github missing redirect location")
			c.JSON(http.StatusBadGateway, gin.H{"error": "github missing redirect location"})
			return
		}
		api.logger.Info().Str("redirect_url", loc).Msg("redirecting to github signed URL")
		// Redirect user directly to GitHub's signed download URL
		c.Redirect(http.StatusTemporaryRedirect, loc)
		return
	}

	// If GitHub streams directly (fallback), proxy it
	c.Header("Content-Disposition", "attachment; filename="+name)
	c.Header("Content-Type", aresp.Header.Get("Content-Type"))
	if contentLength := aresp.Header.Get("Content-Length"); contentLength != "" {
		c.Header("Content-Length", contentLength)
	}
	c.Status(aresp.StatusCode)
	io.Copy(c.Writer, aresp.Body)
}
