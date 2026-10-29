package localworkspace_test

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/praveenmenon/Owlpost/backend/internal/localworkspace"
)

func TestWriteV2Collection_SlugCollisionKeepsBothCollections(t *testing.T) {
	home := t.TempDir()
	a := localworkspace.Collection{ID: "id-aaaa-1111", Name: "Billing API", Requests: []localworkspace.SavedRequest{{ID: "r-a", Name: "Get User", Method: "GET", URL: "https://a"}}}
	b := localworkspace.Collection{ID: "id-bbbb-2222", Name: "Billing-API", Requests: []localworkspace.SavedRequest{{ID: "r-b", Name: "Get User", Method: "GET", URL: "https://b"}}}

	storedA, err := localworkspace.WriteV2Collection(home, a)
	if err != nil {
		t.Fatal(err)
	}
	storedB, err := localworkspace.WriteV2Collection(home, b)
	if err != nil {
		t.Fatal(err)
	}
	if storedA.Slug == storedB.Slug {
		t.Fatalf("colliding names must get distinct folders, both got %q", storedA.Slug)
	}

	cols, err := localworkspace.ReadCollections(home)
	if err != nil {
		t.Fatal(err)
	}
	if len(cols) != 2 {
		t.Fatalf("expected 2 collections, got %d", len(cols))
	}
	byID := map[string]localworkspace.Collection{}
	for _, c := range cols {
		byID[c.ID] = c
	}
	if len(byID["id-aaaa-1111"].Requests) != 1 || byID["id-aaaa-1111"].Requests[0].ID != "r-a" {
		t.Fatalf("collection A requests damaged: %+v", byID["id-aaaa-1111"].Requests)
	}
	if len(byID["id-bbbb-2222"].Requests) != 1 || byID["id-bbbb-2222"].Requests[0].ID != "r-b" {
		t.Fatalf("collection B requests damaged: %+v", byID["id-bbbb-2222"].Requests)
	}
}

func TestWriteV2Collection_RenameKeepsExistingFolder(t *testing.T) {
	home := t.TempDir()
	col := localworkspace.Collection{ID: "c1", Name: "Old Name", Requests: []localworkspace.SavedRequest{{ID: "r1", Name: "Get User", Method: "GET", URL: "https://x"}}}
	stored, err := localworkspace.WriteV2Collection(home, col)
	if err != nil {
		t.Fatal(err)
	}

	renamed := localworkspace.Collection{ID: "c1", Name: "Completely Different", Requests: col.Requests}
	stored2, err := localworkspace.WriteV2Collection(home, renamed)
	if err != nil {
		t.Fatal(err)
	}
	if stored2.Slug != stored.Slug {
		t.Fatalf("rename must keep folder %q, got %q", stored.Slug, stored2.Slug)
	}
	entries, err := os.ReadDir(filepath.Join(home, ".owlpost", "collections"))
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 1 {
		t.Fatalf("rename must not create a second folder, got %d", len(entries))
	}
}

func TestWriteV2Request_DuplicateNameDoesNotOverwriteSibling(t *testing.T) {
	home := t.TempDir()
	col := localworkspace.Collection{ID: "c1", Name: "C", Requests: []localworkspace.SavedRequest{{ID: "r1", Name: "Get User", Method: "GET", URL: "https://1"}}}
	if _, err := localworkspace.WriteV2Collection(home, col); err != nil {
		t.Fatal(err)
	}

	dup := localworkspace.SavedRequest{ID: "r2", Name: "Get User", Method: "POST", URL: "https://2"}
	if err := localworkspace.WriteV2Request(home, col, dup); err != nil {
		t.Fatal(err)
	}
	// Updating the duplicate must also stay in its own file.
	dup.URL = "https://2-updated"
	if err := localworkspace.WriteV2Request(home, col, dup); err != nil {
		t.Fatal(err)
	}

	got, err := localworkspace.GetCollection(home, "c1")
	if err != nil {
		t.Fatal(err)
	}
	if len(got.Requests) != 2 {
		t.Fatalf("expected 2 requests, got %d: %+v", len(got.Requests), got.Requests)
	}
	urls := map[string]string{}
	for _, r := range got.Requests {
		urls[r.ID] = r.URL
	}
	if urls["r1"] != "https://1" || urls["r2"] != "https://2-updated" {
		t.Fatalf("sibling request overwritten: %v", urls)
	}
}

func TestDeleteCollection_RejectsPathTraversalBeforeUnlink(t *testing.T) {
	home := t.TempDir()
	sentinel := filepath.Join(home, "target.json")
	if err := os.WriteFile(sentinel, []byte(`{"keep":true}`), 0o644); err != nil {
		t.Fatal(err)
	}
	err := localworkspace.DeleteCollection(home, "../target")
	if err == nil {
		t.Fatal("expected invalid collection id error")
	}
	if _, statErr := os.Stat(sentinel); statErr != nil {
		t.Fatalf("sentinel must survive path-traversal delete: %v", statErr)
	}
}

func TestWriteEnvironment_RejectsReservedLocalSuffix(t *testing.T) {
	home := t.TempDir()
	// "dev.local" would write to dev.local.yml — the secret companion of "dev".
	err := localworkspace.WriteEnvironment(home, localworkspace.EnvironmentFile{
		Name: "dev.local", Variables: map[string]string{"x": "1"},
	})
	if err == nil {
		t.Fatal("expected invalid environment name for reserved .local suffix")
	}
	if _, statErr := os.Stat(filepath.Join(home, ".owlpost", "environments", "dev.local.yml")); !os.IsNotExist(statErr) {
		t.Fatalf("must not write a colliding public file: %v", statErr)
	}
}

func TestWriteEnvironment_RemovingLastSecretDeletesLocalFile(t *testing.T) {
	home := t.TempDir()
	env := localworkspace.EnvironmentFile{Name: "dev", Variables: map[string]string{"apiKey": "shh", "base": "x"}, SecretKeys: []string{"apiKey"}}
	if err := localworkspace.WriteEnvironment(home, env); err != nil {
		t.Fatal(err)
	}
	localPath := filepath.Join(home, ".owlpost", "environments", "dev.local.yml")
	if _, err := os.Stat(localPath); err != nil {
		t.Fatalf("expected .local.yml to exist: %v", err)
	}

	// Reclassify the secret as public: the stale secret file must go.
	env2 := localworkspace.EnvironmentFile{Name: "dev", Variables: map[string]string{"apiKey": "now-public", "base": "x"}, SecretKeys: nil}
	if err := localworkspace.WriteEnvironment(home, env2); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(localPath); !os.IsNotExist(err) {
		t.Fatalf("expected .local.yml to be removed, stat err=%v", err)
	}
	envs, err := localworkspace.ReadEnvironments(home)
	if err != nil || len(envs) != 1 {
		t.Fatalf("envs=%+v err=%v", envs, err)
	}
	if envs[0].Variables["apiKey"] != "now-public" {
		t.Fatalf("stale secret resurrected/overrode public value: %v", envs[0].Variables)
	}
}
