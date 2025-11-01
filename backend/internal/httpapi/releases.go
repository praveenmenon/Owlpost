package httpapi

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"strings"

	"github.com/gin-gonic/gin"
)

// minimal shapes for GitHub API responses we care about
type ghRelease struct {
	TagName     string        `json:"tag_name"`
	Draft       bool          `json:"draft"`
	PublishedAt string        `json:"published_at"`
	Assets      []ghAssetInfo `json:"assets"`
}

type ghAssetInfo struct {
	ID                 int64  `json:"id"`
	Name               string `json:"name"`
	Size               int64  `json:"size"`
	BrowserDownloadURL string `json:"browser_download_url"`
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
		channel = "latest"
	}

	owner := strings.TrimSpace(os.Getenv("GITHUB_OWNER"))
	repo := strings.TrimSpace(os.Getenv("GITHUB_REPO"))
	token := strings.TrimSpace(os.Getenv("GH_TOKEN"))
	if token == "" {
		token = strings.TrimSpace(os.Getenv("GITHUB_TOKEN"))
	}

	if owner == "" || repo == "" {
		c.String(http.StatusBadRequest, "error: missing GITHUB_OWNER or GITHUB_REPO")
		return
	}

	// Map channel to environment suffix
	var envSuffix string
	switch channel {
	case "alpha":
		envSuffix = "-dev"
	case "beta":
		envSuffix = "-test"
	case "latest":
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
		c.String(http.StatusBadGateway, "error: github request failed")
		return
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		api.logger.Error().Int("status", resp.StatusCode).Msg("github responded with error")
		c.String(resp.StatusCode, "error: github responded with error")
		return
	}

	var releases []ghRelease
	if err := json.NewDecoder(resp.Body).Decode(&releases); err != nil {
		api.logger.Error().Err(err).Msg("invalid github response")
		c.String(http.StatusBadGateway, "error: invalid github response")
		return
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
			// Latest channel: no suffix, clean semver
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
		c.String(http.StatusNotFound, "error: no published releases found for channel %s", channel)
		return
	}

	api.logger.Info().
		Str("channel", channel).
		Str("tag", latestRelease.TagName).
		Bool("draft", latestRelease.Draft).
		Int("asset_count", len(latestRelease.Assets)).
		Msg("Found latest release for channel")

	// Extract version
	version := strings.TrimPrefix(latestRelease.TagName, "v")

	// Determine platform from filename (latest.yml, latest-mac.yml, latest-linux.yml)
	filename := c.Request.URL.Path[strings.LastIndex(c.Request.URL.Path, "/")+1:]
	var platform string
	if strings.Contains(filename, "-mac") {
		platform = "mac"
	} else if strings.Contains(filename, "-linux") {
		platform = "linux"
	} else {
		platform = "win" // default to windows for latest.yml
	}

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

	if manifestAsset != nil {
		// If the manifest exists in the release, fetch and return it directly
		// Use GitHub API endpoint instead of browser_download_url for private repos
		apiURL := fmt.Sprintf("https://api.github.com/repos/%s/%s/releases/assets/%d", owner, repo, manifestAsset.ID)
		api.logger.Info().
			Str("manifest_url", apiURL).
			Int64("asset_id", manifestAsset.ID).
			Msg("Found manifest asset, fetching content via API")
		
		manifestReq, _ := http.NewRequest(http.MethodGet, apiURL, nil)
		if token != "" {
			manifestReq.Header.Set("Authorization", "token "+token)
		}
		// CRITICAL: Must set Accept header to get raw asset content (not JSON metadata)
		manifestReq.Header.Set("Accept", "application/octet-stream")
		
		manifestResp, err := http.DefaultClient.Do(manifestReq)
		if err != nil {
			api.logger.Error().Err(err).Msg("Failed to fetch manifest from GitHub")
		} else {
			defer manifestResp.Body.Close()
			api.logger.Info().Int("status", manifestResp.StatusCode).Msg("Manifest fetch response")

			if manifestResp.StatusCode == http.StatusOK {
				manifestContent, err := io.ReadAll(manifestResp.Body)
				if err == nil {
					api.logger.Info().Int("size", len(manifestContent)).Msg("Successfully fetched manifest, returning")
					c.Header("Content-Type", "text/yaml")
					c.Data(http.StatusOK, "text/yaml", manifestContent)
					return
				} else {
					api.logger.Error().Err(err).Msg("Failed to read manifest content")
				}
			}
		}
	}

	// Fallback: generate manifest from release assets (for backward compatibility)
	var mainAsset *ghAssetInfo
	for i := range latestRelease.Assets {
		a := &latestRelease.Assets[i]
		name := strings.ToLower(a.Name)

		// Platform-specific matching
		if platform == "mac" {
			if strings.HasSuffix(name, ".dmg") && !strings.Contains(name, ".blockmap") {
				mainAsset = a
			}
		} else if platform == "linux" {
			if strings.HasSuffix(name, ".AppImage") && !strings.Contains(name, ".blockmap") {
				mainAsset = a
			}
		} else if platform == "win" {
			if strings.HasSuffix(name, ".exe") && !strings.Contains(name, ".blockmap") {
				mainAsset = a
			}
		}
	}

	if mainAsset == nil {
		c.String(http.StatusNotFound, "error: no installer found for platform %s", platform)
		return
	}

	// Generate YAML response
	// Use empty string for sha512 - electron-updater requires the field but will skip validation with empty value
	yaml := fmt.Sprintf("version: %s\n", version)
	yaml += fmt.Sprintf("releaseDate: %s\n", latestRelease.PublishedAt)
	yaml += fmt.Sprintf("path: /api/desktop-updates/%s/download/%s\n", channel, mainAsset.Name)
	yaml += "sha512: ''\n" // Empty string in quotes
	yaml += fmt.Sprintf("size: %d\n", mainAsset.Size)

	c.Header("Content-Type", "text/yaml")
	c.String(http.StatusOK, yaml)
}

// GET /api/desktop-updates/download/*filepath
// Redirects to signed GitHub S3 URL for desktop app installer downloads
func (api *API) downloadDesktopAsset(c *gin.Context) {
	// Log immediately to confirm function is called
	api.logger.Debug().
		Str("url_path", c.Request.URL.Path).
		Str("raw_url", c.Request.URL.String()).
		Msg("downloadDesktopAsset function entered")

	// Extract filepath (includes leading slash, e.g., "/DataHopper-0.1.25-dev.dmg")
	filepath := c.Param("filepath")

	// Extract channel from URL path since we can't use :channel with *filepath in Gin
	// URL format: /api/desktop-updates/{channel}/download/{filename}
	path := c.Request.URL.Path
	var channel string
	if strings.Contains(path, "/alpha/download/") {
		channel = "alpha"
	} else if strings.Contains(path, "/beta/download/") {
		channel = "beta"
	} else if strings.Contains(path, "/latest/download/") {
		channel = "latest"
	} else {
		channel = "latest" // default fallback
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
		channel = "latest"
		api.logger.Info().Msg("channel param empty, defaulting to latest")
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
	case "alpha":
		envSuffix = "-dev"
	case "beta":
		envSuffix = "-test"
	case "latest":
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
			// Latest channel: no suffix, clean semver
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
