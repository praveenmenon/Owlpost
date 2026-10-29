package localworkspace_test

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/praveenmenon/Owlpost/backend/internal/localworkspace"
)

func fixtureHome(t *testing.T, name string) string {
	t.Helper()
	// testdata/{v1,v2} is laid out as a home directory.
	return filepath.Join("testdata", name)
}

func TestReadCollections_V2Fixture(t *testing.T) {
	cols, err := localworkspace.ReadCollections(fixtureHome(t, "v2"))
	if err != nil {
		t.Fatalf("ReadCollections: %v", err)
	}
	if len(cols) != 1 || cols[0].ID != "col-billing" {
		t.Fatalf("cols: %+v", cols)
	}
	if len(cols[0].Requests) != 1 || cols[0].Requests[0].Name != "Get User" {
		t.Fatalf("requests: %+v", cols[0].Requests)
	}
}

func TestReadCollections_V1FixtureStillReadable(t *testing.T) {
	cols, err := localworkspace.ReadCollections(fixtureHome(t, "v1"))
	if err != nil {
		t.Fatalf("ReadCollections: %v", err)
	}
	if len(cols) != 1 || cols[0].ID != "sample" || len(cols[0].Requests) != 1 {
		t.Fatalf("cols: %+v", cols)
	}
}

func TestWriteAndReadV2RoundTrip(t *testing.T) {
	home := t.TempDir()
	col := localworkspace.Collection{
		ID: "c1", Name: "Billing API",
		Requests: []localworkspace.SavedRequest{
			{ID: "r1", Name: "Get User", Method: "GET", URL: "https://x/users/1", Headers: []localworkspace.HeaderKV{}, Body: nil},
			{ID: "r2", Name: "Get User", Method: "POST", URL: "https://x/users", Headers: []localworkspace.HeaderKV{}},
		},
	}
	if _, err := localworkspace.WriteV2Collection(home, col); err != nil {
		t.Fatal(err)
	}
	cols, err := localworkspace.ReadCollections(home)
	if err != nil || len(cols) != 1 || len(cols[0].Requests) != 2 {
		t.Fatalf("cols=%+v err=%v", cols, err)
	}
	if _, err := os.Stat(filepath.Join(home, ".owlpost", ".gitignore")); err != nil {
		t.Fatalf("gitignore: %v", err)
	}
}

func TestConvertV1ToV2_KeepsV1AndCopiesProtos(t *testing.T) {
	home := t.TempDir()
	// Copy the v1 fixture tree into a temp home.
	src := fixtureHome(t, "v1")
	_ = filepath.Walk(src, func(p string, info os.FileInfo, err error) error {
		if err != nil {
			return err
		}
		rel, _ := filepath.Rel(src, p)
		dst := filepath.Join(home, rel)
		if info.IsDir() {
			return os.MkdirAll(dst, 0o755)
		}
		b, err := os.ReadFile(p)
		if err != nil {
			return err
		}
		return os.WriteFile(dst, b, 0o644)
	})
	if err := localworkspace.ConvertV1ToV2(home); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(home, "collections", "sample.json")); err != nil {
		t.Fatalf("v1 blob must be kept: %v", err)
	}
	cols, err := localworkspace.ReadCollections(home)
	if err != nil || len(cols) != 1 || len(cols[0].Requests) != 1 {
		t.Fatalf("cols=%+v err=%v", cols, err)
	}
	merged, err := localworkspace.MergeProtosForCollection(home, "sample")
	if err != nil || merged["demo.proto"] == nil {
		t.Fatalf("merged=%v err=%v", merged, err)
	}
}

func TestEnvironmentSecretSplit(t *testing.T) {
	home := t.TempDir()
	env := localworkspace.EnvironmentFile{
		Name:       "dev",
		Variables:  map[string]string{"baseUrl": "https://dev", "apiKey": "shh"},
		SecretKeys: []string{"apiKey"},
	}
	if err := localworkspace.WriteEnvironment(home, env); err != nil {
		t.Fatal(err)
	}
	pub, err := os.ReadFile(filepath.Join(home, ".owlpost", "environments", "dev.yml"))
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(pub), "shh") {
		t.Fatal("secret value leaked into public env file")
	}
	envs, err := localworkspace.ReadEnvironments(home)
	if err != nil || len(envs) != 1 || envs[0].Variables["apiKey"] != "shh" {
		t.Fatalf("envs=%+v err=%v", envs, err)
	}
}

func TestProtoRootsAndHash(t *testing.T) {
	home := t.TempDir()
	root := filepath.Join(home, "protos-src")
	if err := os.MkdirAll(root, 0o755); err != nil {
		t.Fatal(err)
	}
	proto := []byte(`syntax="proto3"; package p; message M{}`)
	if err := os.WriteFile(filepath.Join(root, "a.proto"), proto, 0o644); err != nil {
		t.Fatal(err)
	}
	col := localworkspace.Collection{ID: "c1", Name: "C", ProtoRoots: []string{root}}
	if _, err := localworkspace.WriteV2Collection(home, col); err != nil {
		t.Fatal(err)
	}
	merged, err := localworkspace.MergeProtosForCollection(home, "c1")
	if err != nil || string(merged["a.proto"]) != string(proto) {
		t.Fatalf("merged=%v err=%v", merged, err)
	}
	h1, err := localworkspace.ProtoTreeHash(home, &col)
	if err != nil || h1 == "" {
		t.Fatalf("hash=%q err=%v", h1, err)
	}
	if err := os.WriteFile(filepath.Join(root, "a.proto"), []byte(`syntax="proto3"; package p2; message M{}`), 0o644); err != nil {
		t.Fatal(err)
	}
	h2, _ := localworkspace.ProtoTreeHash(home, &col)
	if h1 == h2 {
		t.Fatal("hash must change when a protoRoot file changes")
	}
}

func TestResolveUsesPublicEnvFile(t *testing.T) {
	home := t.TempDir()
	if err := localworkspace.WriteEnvironment(home, localworkspace.EnvironmentFile{
		Name:      "dev",
		Variables: map[string]string{"baseUrl": "https://dev.example.com"},
	}); err != nil {
		t.Fatal(err)
	}
	col := &localworkspace.Collection{ID: "c1", Name: "C"}
	req := &localworkspace.SavedRequest{ID: "r1", Name: "R", Method: "GET", URL: "{{baseUrl}}/x"}
	res := localworkspace.ResolveOrAsk(col, req, localworkspace.EnvConfig{Home: home, ActiveEnv: "dev"})
	if len(res.RequiredInputs) != 0 || res.DiskResolved["baseUrl"] != "https://dev.example.com" {
		t.Fatalf("res=%+v", res)
	}
}

func TestDeleteCollectionV2(t *testing.T) {
	home := t.TempDir()
	col := localworkspace.Collection{ID: "c9", Name: "Temp"}
	if _, err := localworkspace.WriteV2Collection(home, col); err != nil {
		t.Fatal(err)
	}
	if err := localworkspace.DeleteCollection(home, "c9"); err != nil {
		t.Fatal(err)
	}
	cols, _ := localworkspace.ReadCollections(home)
	if len(cols) != 0 {
		t.Fatalf("cols=%+v", cols)
	}
	if err := localworkspace.DeleteCollection(home, "c9"); err == nil {
		t.Fatal("second delete should error")
	}
}
