package localworkspace

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"

	"github.com/praveenmenon/Owlpost/backend/internal/registry"
	"gopkg.in/yaml.v3"
)

// v2 layout lives under <home>/.owlpost/ (see docs/collection-format-v2.md).

func v2Root(home string) string { return filepath.Join(home, ".owlpost") }

func v2CollectionsDir(home string) string {
	return filepath.Join(v2Root(home), "collections")
}

func v2CollectionDir(home, slug string) string {
	return filepath.Join(v2CollectionsDir(home), slug)
}

func v2EnvironmentsDir(home string) string {
	return filepath.Join(v2Root(home), "environments")
}

func v2GlobalProtosDir(home string) string {
	return filepath.Join(v2Root(home), "protos", "global")
}

var slugNonAlnum = regexp.MustCompile(`[^a-z0-9]+`)

// Slugify turns a display name into a filesystem-safe slug.
func Slugify(name string) string {
	s := slugNonAlnum.ReplaceAllString(strings.ToLower(strings.TrimSpace(name)), "-")
	s = strings.Trim(s, "-")
	if s == "" {
		return "collection"
	}
	return s
}

// CollectionSlug is the v2 folder name for a collection.
func CollectionSlug(col Collection) string {
	if col.Slug != "" {
		return col.Slug
	}
	return Slugify(col.Name)
}

// v2DirOwnerID returns the collection id recorded in a v2 folder's
// owlpost.yml, or "" when the folder has no readable metadata.
func v2DirOwnerID(home, slug string) string {
	raw, err := os.ReadFile(filepath.Join(v2CollectionDir(home, slug), "owlpost.yml"))
	if err != nil {
		return ""
	}
	var meta struct {
		ID string `yaml:"id"`
	}
	if err := yaml.Unmarshal(raw, &meta); err != nil {
		return ""
	}
	return meta.ID
}

// findV2SlugForID scans v2 folders for the one owned by a collection id.
func findV2SlugForID(home, id string) string {
	entries, err := os.ReadDir(v2CollectionsDir(home))
	if err != nil {
		return ""
	}
	for _, e := range entries {
		if e.IsDir() && v2DirOwnerID(home, e.Name()) == id && id != "" {
			return e.Name()
		}
	}
	return ""
}

// resolveV2Slug picks the v2 folder for a collection without ever
// claiming a folder owned by a different collection: an explicit slug or
// the folder already owned by this id wins (so renames keep their
// folder), then the name slug, then id-suffixed variants. Distinct
// collections whose names slugify alike ("Billing API" / "Billing-API")
// therefore get distinct folders instead of overwriting each other.
func resolveV2Slug(home string, col Collection) string {
	usable := func(slug string) bool {
		if slug == "" {
			return false
		}
		owner := v2DirOwnerID(home, slug)
		return owner == "" || owner == col.ID
	}
	if col.Slug != "" && usable(col.Slug) {
		return col.Slug
	}
	if owned := findV2SlugForID(home, col.ID); owned != "" {
		return owned
	}
	base := Slugify(col.Name)
	if usable(base) {
		return base
	}
	suffix := col.ID
	if len(suffix) > 8 {
		suffix = suffix[:8]
	}
	suffix = Slugify(suffix)
	if candidate := base + "-" + suffix; usable(candidate) {
		return candidate
	}
	for i := 2; ; i++ {
		candidate := fmt.Sprintf("%s-%d", base, i)
		if usable(candidate) {
			return candidate
		}
	}
}

func requestFileBase(req SavedRequest, used map[string]bool) string {
	base := Slugify(req.Name)
	candidate := base
	if used[candidate] {
		suffix := req.ID
		if len(suffix) > 8 {
			suffix = suffix[:8]
		}
		candidate = base + "-" + suffix
		for i := 2; used[candidate]; i++ {
			candidate = fmt.Sprintf("%s-%s-%d", base, suffix, i)
		}
	}
	used[candidate] = true
	return candidate
}

// occupiedRequestBases returns the file basenames (without .yml) already
// present in a requests directory.
func occupiedRequestBases(reqDir string) map[string]bool {
	used := make(map[string]bool)
	entries, err := os.ReadDir(reqDir)
	if err != nil {
		return used
	}
	for _, e := range entries {
		if !e.IsDir() && strings.HasSuffix(e.Name(), ".yml") {
			used[strings.TrimSuffix(e.Name(), ".yml")] = true
		}
	}
	return used
}

// ReadV2Collections reads folder-per-collection YAML trees under .owlpost/.
func ReadV2Collections(home string) ([]Collection, error) {
	dir := v2CollectionsDir(home)
	entries, err := os.ReadDir(dir)
	if err != nil {
		if os.IsNotExist(err) {
			return nil, nil
		}
		return nil, err
	}
	var out []Collection
	for _, entry := range entries {
		if !entry.IsDir() {
			continue
		}
		col, err := readV2Collection(home, entry.Name())
		if err != nil {
			continue
		}
		out = append(out, col)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Name < out[j].Name })
	return out, nil
}

func readV2Collection(home, slug string) (Collection, error) {
	colDir := v2CollectionDir(home, slug)
	data, err := os.ReadFile(filepath.Join(colDir, "owlpost.yml"))
	if err != nil {
		return Collection{}, err
	}
	var col Collection
	if err := yaml.Unmarshal(data, &col); err != nil {
		return Collection{}, fmt.Errorf("parse owlpost.yml for %s: %w", slug, err)
	}
	col.Slug = slug
	reqDir := filepath.Join(colDir, "requests")
	entries, err := os.ReadDir(reqDir)
	if err != nil && !os.IsNotExist(err) {
		return Collection{}, err
	}
	for _, entry := range entries {
		if entry.IsDir() || !strings.HasSuffix(entry.Name(), ".yml") {
			continue
		}
		raw, err := os.ReadFile(filepath.Join(reqDir, entry.Name()))
		if err != nil {
			continue
		}
		var req SavedRequest
		if err := yaml.Unmarshal(raw, &req); err != nil {
			continue
		}
		if req.Headers == nil {
			req.Headers = []HeaderKV{}
		}
		col.Requests = append(col.Requests, req)
	}
	if col.Requests == nil {
		col.Requests = []SavedRequest{}
	}
	return col, nil
}

// WriteV2Collection writes owlpost.yml, one YAML file per request, and the
// .gitignore guard. It does not touch uploaded protos already on disk except
// when col carries none (protos are managed by the proto write paths).
func WriteV2Collection(home string, col Collection) (Collection, error) {
	slug := resolveV2Slug(home, col)
	col.Slug = slug
	colDir := v2CollectionDir(home, slug)
	reqDir := filepath.Join(colDir, "requests")
	if err := os.MkdirAll(reqDir, 0o755); err != nil {
		return Collection{}, err
	}
	if err := os.MkdirAll(filepath.Join(colDir, "protos"), 0o755); err != nil {
		return Collection{}, err
	}
	meta, err := yaml.Marshal(col)
	if err != nil {
		return Collection{}, err
	}
	if err := os.WriteFile(filepath.Join(colDir, "owlpost.yml"), meta, 0o644); err != nil {
		return Collection{}, err
	}
	used := make(map[string]bool)
	want := make(map[string]bool)
	for _, req := range col.Requests {
		base := requestFileBase(req, used)
		want[base+".yml"] = true
		toWrite := req
		if toWrite.Headers == nil {
			toWrite.Headers = []HeaderKV{}
		}
		raw, err := yaml.Marshal(toWrite)
		if err != nil {
			return Collection{}, err
		}
		target := filepath.Join(reqDir, base+".yml")
		if existing, err := os.ReadFile(target); err != nil || string(existing) != string(raw) {
			if err := os.WriteFile(target, raw, 0o644); err != nil {
				return Collection{}, err
			}
		}
	}
	// Remove request files that no longer exist in the collection.
	if entries, err := os.ReadDir(reqDir); err == nil {
		for _, e := range entries {
			if !e.IsDir() && strings.HasSuffix(e.Name(), ".yml") && !want[e.Name()] {
				_ = os.Remove(filepath.Join(reqDir, e.Name()))
			}
		}
	}
	if err := ensureV2Gitignore(home); err != nil {
		return Collection{}, err
	}
	return col, nil
}

// WriteV2Request writes a single request file without rewriting the others.
func WriteV2Request(home string, col Collection, req SavedRequest) error {
	full, err := GetCollection(home, col.ID)
	if err != nil {
		// New collection: write the whole tree.
		col.Requests = []SavedRequest{req}
		_, err := WriteV2Collection(home, col)
		return err
	}
	slug := CollectionSlug(*full)
	reqDir := filepath.Join(v2CollectionDir(home, slug), "requests")
	if err := os.MkdirAll(reqDir, 0o755); err != nil {
		return err
	}
	// Find the existing file for this request id so renames replace it.
	removeRequestFileForID(reqDir, req.ID, "")
	// Allocate the filename against the requests that remain, so a
	// duplicate name disambiguates instead of overwriting a sibling.
	used := occupiedRequestBases(reqDir)
	base := requestFileBase(req, used)
	raw, err := yaml.Marshal(req)
	if err != nil {
		return err
	}
	return os.WriteFile(filepath.Join(reqDir, base+".yml"), raw, 0o644)
}

// DeleteV2Request removes one request file by request id.
func DeleteV2Request(home string, col Collection, requestID string) error {
	slug := col.Slug
	if full, err := GetCollection(home, col.ID); err == nil {
		slug = CollectionSlug(*full)
	} else if slug == "" {
		slug = resolveV2Slug(home, col)
	}
	reqDir := filepath.Join(v2CollectionDir(home, slug), "requests")
	return removeRequestFileForID(reqDir, requestID, "")
}

func removeRequestFileForID(reqDir, requestID, keep string) error {
	entries, err := os.ReadDir(reqDir)
	if err != nil {
		if os.IsNotExist(err) {
			return nil
		}
		return err
	}
	for _, e := range entries {
		if e.IsDir() || !strings.HasSuffix(e.Name(), ".yml") || e.Name() == keep {
			continue
		}
		raw, err := os.ReadFile(filepath.Join(reqDir, e.Name()))
		if err != nil {
			continue
		}
		var req SavedRequest
		if yaml.Unmarshal(raw, &req) == nil && req.ID == requestID {
			return os.Remove(filepath.Join(reqDir, e.Name()))
		}
	}
	return fmt.Errorf("request not found: %s", requestID)
}

// DeleteCollection removes a v2 folder and any leftover v1 blob for the id.
func DeleteCollection(home, id string) error {
	// Sanitize before any path work: a raw `../target` would otherwise build
	// collections/../target.json (= {home}/target.json) and unlink it.
	safeID, err := sanitizeCollectionID(id)
	if err != nil {
		return err
	}
	cols, err := ReadCollections(home)
	if err != nil {
		return err
	}
	found := false
	for _, col := range cols {
		if col.ID != safeID {
			continue
		}
		found = true
		if col.Slug != "" {
			if err := os.RemoveAll(v2CollectionDir(home, col.Slug)); err != nil {
				return err
			}
		}
	}
	if !found {
		return fmt.Errorf("collection not found: %s", safeID)
	}
	// Leftover v1 blob / proto dir for the same id (sample's blob is sample.json).
	blob := safeID + ".json"
	if safeID == "sample" {
		blob = "sample.json"
	}
	_ = os.Remove(filepath.Join(collectionsDir(home), blob))
	if dir, err := collectionProtosDir(home, safeID); err == nil {
		_ = os.RemoveAll(filepath.Dir(dir))
	}
	return nil
}

func ensureV2Gitignore(home string) error {
	root := v2Root(home)
	if err := os.MkdirAll(root, 0o755); err != nil {
		return err
	}
	path := filepath.Join(root, ".gitignore")
	if _, err := os.Stat(path); err == nil {
		return nil
	}
	return os.WriteFile(path, []byte("*.local.yml\n"), 0o644)
}

// ConvertV1ToV2 migrates every v1 blob that has no v2 tree yet. V1 files are
// left in place so a failed migration loses nothing.
func ConvertV1ToV2(home string) error {
	dir := collectionsDir(home)
	entries, err := os.ReadDir(dir)
	if err != nil {
		if os.IsNotExist(err) {
			return nil
		}
		return err
	}
	existing, _ := ReadV2Collections(home)
	have := make(map[string]bool, len(existing))
	for _, c := range existing {
		have[c.ID] = true
	}
	for _, entry := range entries {
		if entry.IsDir() || !strings.HasSuffix(entry.Name(), ".json") {
			continue
		}
		col, err := readCollectionFile(filepath.Join(dir, entry.Name()))
		if err != nil || have[col.ID] {
			continue
		}
		stored, err := WriteV2Collection(home, col)
		if err != nil {
			continue // leave this one as v1; others still migrate
		}
		// Copy uploaded protos from collections/{id}/protos into the v2 tree.
		if src, err := collectionProtosDir(home, col.ID); err == nil {
			dst := filepath.Join(v2CollectionDir(home, CollectionSlug(stored)), "protos")
			_ = copyProtoTree(src, dst)
		}
		have[col.ID] = true
	}
	return nil
}

func copyProtoTree(src, dst string) error {
	return filepath.Walk(src, func(path string, info os.FileInfo, err error) error {
		if err != nil {
			return nil
		}
		rel, err := filepath.Rel(src, path)
		if err != nil || rel == "." {
			return nil
		}
		target := filepath.Join(dst, rel)
		if info.IsDir() {
			return os.MkdirAll(target, 0o755)
		}
		data, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
			return err
		}
		return os.WriteFile(target, data, 0o644)
	})
}

// ReadEnvironments reads public env files, merging secret values from the
// matching .local.yml when present (same machine only).
func ReadEnvironments(home string) ([]EnvironmentFile, error) {
	dir := v2EnvironmentsDir(home)
	entries, err := os.ReadDir(dir)
	if err != nil {
		if os.IsNotExist(err) {
			return nil, nil
		}
		return nil, err
	}
	var out []EnvironmentFile
	for _, e := range entries {
		name := e.Name()
		if e.IsDir() || !strings.HasSuffix(name, ".yml") || strings.HasSuffix(name, ".local.yml") {
			continue
		}
		env, err := readEnvironmentFile(filepath.Join(dir, name))
		if err != nil {
			continue
		}
		if local, err := readEnvironmentFile(filepath.Join(dir, strings.TrimSuffix(name, ".yml")+".local.yml")); err == nil {
			if env.Variables == nil {
				env.Variables = map[string]string{}
			}
			for k, v := range local.Variables {
				env.Variables[k] = v
			}
		}
		out = append(out, env)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Name < out[j].Name })
	return out, nil
}

// ReadPublicEnvironment returns only the public file (no secret values).
func ReadPublicEnvironment(home, name string) (*EnvironmentFile, error) {
	safe, err := sanitizeEnvironmentName(name)
	if err != nil {
		return nil, err
	}
	env, err := readEnvironmentFile(filepath.Join(v2EnvironmentsDir(home), safe+".yml"))
	if err != nil {
		return nil, err
	}
	return &env, nil
}

// ReadEnvironment returns the public env merged with same-machine secrets
// from `{name}.local.yml` when present. Used by MCP resolution so guest
// secret values match what the desktop merged view already shows.
func ReadEnvironment(home, name string) (*EnvironmentFile, error) {
	env, err := ReadPublicEnvironment(home, name)
	if err != nil {
		return nil, err
	}
	safe, err := sanitizeEnvironmentName(name)
	if err != nil {
		return nil, err
	}
	if local, err := readEnvironmentFile(filepath.Join(v2EnvironmentsDir(home), safe+".local.yml")); err == nil {
		if env.Variables == nil {
			env.Variables = map[string]string{}
		}
		for k, v := range local.Variables {
			env.Variables[k] = v
		}
	}
	return env, nil
}

func readEnvironmentFile(path string) (EnvironmentFile, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return EnvironmentFile{}, err
	}
	var env EnvironmentFile
	if err := yaml.Unmarshal(data, &env); err != nil {
		return EnvironmentFile{}, err
	}
	return env, nil
}

// WriteEnvironment writes the public file and the secret-only local file.
// Secret values are never written into the public file.
func WriteEnvironment(home string, env EnvironmentFile) error {
	safe, err := sanitizeEnvironmentName(env.Name)
	if err != nil {
		return err
	}
	dir := v2EnvironmentsDir(home)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	secretSet := make(map[string]bool, len(env.SecretKeys))
	for _, k := range env.SecretKeys {
		secretSet[k] = true
	}
	public := EnvironmentFile{Name: env.Name, SecretKeys: env.SecretKeys, Variables: map[string]string{}}
	local := EnvironmentFile{Name: env.Name, Variables: map[string]string{}}
	for k, v := range env.Variables {
		if secretSet[k] {
			local.Variables[k] = v
		} else {
			public.Variables[k] = v
		}
	}
	raw, err := yaml.Marshal(public)
	if err != nil {
		return err
	}
	if err := os.WriteFile(filepath.Join(dir, safe+".yml"), raw, 0o644); err != nil {
		return err
	}
	localPath := filepath.Join(dir, safe+".local.yml")
	if len(local.Variables) > 0 {
		rawLocal, err := yaml.Marshal(local)
		if err != nil {
			return err
		}
		if err := os.WriteFile(localPath, rawLocal, 0o600); err != nil {
			return err
		}
		// WriteFile mode only applies on creation; tighten existing files too.
		if err := os.Chmod(localPath, 0o600); err != nil {
			return err
		}
	} else if err := os.Remove(localPath); err != nil && !os.IsNotExist(err) {
		// No secrets remain: a stale .local.yml would resurrect deleted
		// (or newly public) values on the next read.
		return err
	}
	return ensureV2Gitignore(home)
}

// DeleteEnvironment removes both the public and local env files.
func DeleteEnvironment(home, name string) error {
	safe, err := sanitizeEnvironmentName(name)
	if err != nil {
		return err
	}
	dir := v2EnvironmentsDir(home)
	_ = os.Remove(filepath.Join(dir, safe+".local.yml"))
	if err := os.Remove(filepath.Join(dir, safe+".yml")); err != nil && !os.IsNotExist(err) {
		return err
	}
	return nil
}

// ProtoTreeHash hashes the full compile set for a collection (hash-on-send).
func ProtoTreeHash(home string, col *Collection) (string, error) {
	files, err := mergedProtoFiles(home, col)
	if err != nil {
		return "", err
	}
	names := make([]string, 0, len(files))
	for n := range files {
		names = append(names, n)
	}
	sort.Strings(names)
	h := sha256.New()
	for _, n := range names {
		h.Write([]byte(n))
		h.Write([]byte{0})
		h.Write(files[n])
		h.Write([]byte{0})
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}

// mergedProtoFiles resolves global + protoRoots + collection copies.
// Precedence: collection copies > protoRoots (in order) > global. A
// higher tier shadows a lower-tier file with the same path, basename, or
// byte-identical content (see registry.MergeProtoTiers).
func mergedProtoFiles(home string, col *Collection) (map[string][]byte, error) {
	global := make(map[string][]byte)
	for _, dir := range []string{globalProtosDir(home), v2GlobalProtosDir(home)} {
		files, err := readProtosInDir(dir)
		if err != nil {
			return nil, err
		}
		for k, v := range files {
			global[k] = v
		}
	}
	tiers := []registry.ProtoFileTier{{Scope: "global", Files: global}}

	if col != nil {
		for _, root := range col.ProtoRoots {
			root = strings.TrimSpace(root)
			if root == "" {
				continue
			}
			abs := root
			if !filepath.IsAbs(abs) {
				abs = filepath.Join(home, abs)
			}
			files, err := readProtosInDir(abs)
			if err != nil {
				continue // a missing root must not break uploaded protos
			}
			tiers = append(tiers, registry.ProtoFileTier{Scope: "protoRoot:" + root, Files: files})
		}

		// Collection copies: legacy {id}/protos merged under the v2 slug
		// folder (v2 wins on exact-path repeats within the tier).
		collection := make(map[string][]byte)
		dirs := []string{filepath.Join(v2CollectionDir(home, resolveV2Slug(home, *col)), "protos")}
		if legacy, err := collectionProtosDir(home, col.ID); err == nil {
			dirs = []string{legacy, dirs[0]}
		}
		for _, dir := range dirs {
			files, err := readProtosInDir(dir)
			if err != nil {
				return nil, err
			}
			for k, v := range files {
				collection[k] = v
			}
		}
		tiers = append(tiers, registry.ProtoFileTier{Scope: "collection", Files: collection})
	}

	merged, _ := registry.MergeProtoTiers(tiers)
	return merged, nil
}
