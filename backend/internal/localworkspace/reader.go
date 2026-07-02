package localworkspace

import (
	"encoding/json"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
)

// ReadCollections reads all version-1 collection JSON files from ~/OwlPost/collections/.
func ReadCollections(home string) ([]Collection, error) {
	dir := collectionsDir(home)
	entries, err := os.ReadDir(dir)
	if err != nil {
		if os.IsNotExist(err) {
			return nil, nil
		}
		return nil, err
	}
	var out []Collection
	for _, entry := range entries {
		if entry.IsDir() || !strings.HasSuffix(entry.Name(), ".json") {
			continue
		}
		col, err := readCollectionFile(filepath.Join(dir, entry.Name()))
		if err != nil {
			continue
		}
		out = append(out, col)
	}
	return out, nil
}

func readCollectionFile(path string) (Collection, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return Collection{}, err
	}
	var col Collection
	if err := json.Unmarshal(data, &col); err != nil {
		return Collection{}, err
	}
	if col.Version != 1 {
		return Collection{}, fmt.Errorf("unsupported collection version")
	}
	return col, nil
}

// GetCollectionByName returns a collection by exact display name.
func GetCollectionByName(home, name string) (*Collection, error) {
	name = strings.TrimSpace(name)
	if name == "" {
		return nil, fmt.Errorf("collection name is required")
	}
	cols, err := ReadCollections(home)
	if err != nil {
		return nil, err
	}
	var matches []Collection
	for i := range cols {
		if cols[i].Name == name {
			matches = append(matches, cols[i])
		}
	}
	if len(matches) == 1 {
		col := matches[0]
		return &col, nil
	}
	if len(matches) > 1 {
		return nil, fmt.Errorf("ambiguous collection name %q matches %d collections", name, len(matches))
	}
	return nil, fmt.Errorf("collection not found: %s", name)
}

// GetCollection returns a collection by id.
func GetCollection(home, id string) (*Collection, error) {
	cols, err := ReadCollections(home)
	if err != nil {
		return nil, err
	}
	for i := range cols {
		if cols[i].ID == id {
			return &cols[i], nil
		}
	}
	return nil, fmt.Errorf("collection not found: %s", id)
}

// FindRequest locates a request by id (required) or exact name.
func FindRequest(col *Collection, requestID, requestName string) (*SavedRequest, error) {
	if col == nil {
		return nil, fmt.Errorf("collection is required")
	}
	requestID = strings.TrimSpace(requestID)
	requestName = strings.TrimSpace(requestName)
	if requestID == "" && requestName == "" {
		return nil, fmt.Errorf("request name is required")
	}
	var byName []*SavedRequest
	for i := range col.Requests {
		r := &col.Requests[i]
		if requestID != "" && r.ID == requestID {
			return r, nil
		}
		if requestName != "" && r.Name == requestName {
			byName = append(byName, r)
		}
	}
	if requestID != "" {
		return nil, fmt.Errorf("request not found: %s", requestID)
	}
	if len(byName) == 1 {
		return byName[0], nil
	}
	if len(byName) > 1 {
		return nil, fmt.Errorf("ambiguous request name %q matches %d requests", requestName, len(byName))
	}
	return nil, fmt.Errorf("request not found: %s", requestName)
}

// MergeProtosForCollection merges global + collection-scoped protos (TS mergeProtosForCollection).
func MergeProtosForCollection(home, collectionID string) (map[string][]byte, error) {
	merged := make(map[string][]byte)
	global, err := readProtosInDir(globalProtosDir(home))
	if err != nil {
		return nil, err
	}
	for k, v := range global {
		merged[k] = v
	}
	colProtoDir, err := collectionProtosDir(home, collectionID)
	if err != nil {
		return nil, err
	}
	colProtos, err := readProtosInDir(colProtoDir)
	if err != nil {
		return nil, err
	}
	for k, v := range colProtos {
		merged[k] = v
	}
	return merged, nil
}

func readProtosInDir(dir string) (map[string][]byte, error) {
	out := make(map[string][]byte)
	if _, err := os.Stat(dir); err != nil {
		if os.IsNotExist(err) {
			return out, nil
		}
		return nil, err
	}
	err := filepath.WalkDir(dir, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.IsDir() || !strings.HasSuffix(strings.ToLower(d.Name()), ".proto") {
			return nil
		}
		content, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		rel, err := filepath.Rel(dir, path)
		if err != nil {
			return err
		}
		out[filepath.ToSlash(rel)] = content
		return nil
	})
	return out, err
}

// SummarizeCollections builds list_collections output.
func SummarizeCollections(cols []Collection) []CollectionSummary {
	out := make([]CollectionSummary, 0, len(cols))
	for _, col := range cols {
		out = append(out, CollectionSummary{
			ID:           col.ID,
			Name:         col.Name,
			Description:  col.Description,
			RequestCount: len(col.Requests),
			Stats:        col.Stats,
		})
	}
	return out
}
