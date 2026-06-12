package httpapi

import (
	"sync"
	"testing"
	"time"
)

// resetCache clears the manifest cache and restores the default TTL.
// Must be called at the start of each test to ensure isolation.
func resetCache(t *testing.T) {
	t.Helper()
	clearManifestCache()
	manifestCacheMu.Lock()
	manifestCacheTTL = 5 * time.Minute
	manifestCacheMu.Unlock()
}

func TestManifestCache_MissOnEmpty(t *testing.T) {
	resetCache(t)

	content, ok := getManifestCache("prod/latest-mac.yml")
	if ok {
		t.Error("expected cache miss on empty cache, got hit")
	}
	if content != "" {
		t.Errorf("expected empty content on miss, got %q", content)
	}
}

func TestManifestCache_StoreAndHit(t *testing.T) {
	resetCache(t)

	key := "prod/latest-mac.yml"
	manifest := "version: 0.1.35\nreleaseDate: 2026-02-09T21:26:28.593Z\n"

	setManifestCache(key, manifest)

	content, ok := getManifestCache(key)
	if !ok {
		t.Fatal("expected cache hit after store, got miss")
	}
	if content != manifest {
		t.Errorf("cached content mismatch:\n  got:  %q\n  want: %q", content, manifest)
	}
}

func TestManifestCache_Expiry(t *testing.T) {
	resetCache(t)

	// Use a very short TTL for this test
	manifestCacheMu.Lock()
	manifestCacheTTL = 50 * time.Millisecond
	manifestCacheMu.Unlock()

	key := "prod/latest-mac.yml"
	setManifestCache(key, "version: 0.1.35\n")

	// Should hit immediately
	if _, ok := getManifestCache(key); !ok {
		t.Fatal("expected cache hit immediately after store")
	}

	// Poll until the entry expires instead of a fixed sleep, which avoids
	// flakiness when the test runner is under load.
	deadline := time.After(2 * time.Second)
	ticker := time.NewTicker(10 * time.Millisecond)
	defer ticker.Stop()

	expired := false
	for !expired {
		select {
		case <-ticker.C:
			if _, ok := getManifestCache(key); !ok {
				expired = true
			}
		case <-deadline:
			t.Fatal("cache entry did not expire within deadline")
		}
	}
}

func TestManifestCache_KeysAreIndependent(t *testing.T) {
	resetCache(t)

	prodKey := "prod/latest-mac.yml"
	devKey := "dev/latest-mac.yml"

	setManifestCache(prodKey, "version: 0.1.35\n")

	// prod should hit
	if _, ok := getManifestCache(prodKey); !ok {
		t.Error("expected cache hit for prod key")
	}

	// dev should miss (never stored)
	if _, ok := getManifestCache(devKey); ok {
		t.Error("expected cache miss for dev key, got hit")
	}
}

func TestManifestCache_Overwrite(t *testing.T) {
	resetCache(t)

	key := "prod/latest-mac.yml"
	setManifestCache(key, "version: 0.1.34\n")
	setManifestCache(key, "version: 0.1.35\n")

	content, ok := getManifestCache(key)
	if !ok {
		t.Fatal("expected cache hit after overwrite")
	}
	if content != "version: 0.1.35\n" {
		t.Errorf("expected overwritten value, got %q", content)
	}
}

func TestManifestCache_ConcurrentAccess(t *testing.T) {
	resetCache(t)

	const goroutines = 50
	const iterations = 100

	var wg sync.WaitGroup
	wg.Add(goroutines)

	for g := 0; g < goroutines; g++ {
		go func(id int) {
			defer wg.Done()
			for i := 0; i < iterations; i++ {
				key := "prod/latest-mac.yml"
				manifest := "version: 0.1.35\n"

				// Mix reads and writes
				if i%2 == 0 {
					setManifestCache(key, manifest)
				} else {
					getManifestCache(key)
				}
			}
		}(g)
	}

	wg.Wait()
	// The test itself always passes (no assertions on concurrent values).
	// Its real value comes from running under the race detector:
	//   go test -race -run TestManifestCache_ConcurrentAccess ./internal/httpapi/...
	// The race detector will fail the test if any unsynchronised access is found.
}

const sampleManifest = `version: 0.1.50
releaseDate: '2026-06-09T00:00:00.000Z'
files:
  - url: Owlpost-0.1.50-arm64-mac.zip
    sha512: abc123maczip
    size: 100
  - url: Owlpost-0.1.50-x64.dmg
    sha512: def456dmg
    size: 200
  - url: Owlpost-0.1.50-x64.exe
    sha512: win789exe
    size: 300
  - url: Owlpost-0.1.50-x64.AppImage
    sha512: linux101
    size: 400
`

func TestSelectManifestAsset_Mac(t *testing.T) {
	_, sha, size, base := selectManifestAsset("latest-mac.yml", sampleManifest, "0.1.50")
	if base != "Owlpost-0.1.50-arm64-mac.zip" {
		t.Fatalf("expected mac arm64 zip, got %q", base)
	}
	if sha != "abc123maczip" || size != 100 {
		t.Fatalf("unexpected mac zip metadata: sha=%q size=%d", sha, size)
	}
}

func TestSelectManifestAsset_Windows(t *testing.T) {
	_, sha, size, base := selectManifestAsset("latest.yml", sampleManifest, "0.1.50")
	if base != "Owlpost-0.1.50-x64.exe" {
		t.Fatalf("expected windows exe, got %q", base)
	}
	if sha != "win789exe" || size != 300 {
		t.Fatalf("unexpected windows exe metadata: sha=%q size=%d", sha, size)
	}
}

func TestSelectManifestAsset_Linux(t *testing.T) {
	_, sha, size, base := selectManifestAsset("latest-linux.yml", sampleManifest, "0.1.50")
	if base != "Owlpost-0.1.50-x64.AppImage" {
		t.Fatalf("expected linux appimage, got %q", base)
	}
	if sha != "linux101" || size != 400 {
		t.Fatalf("unexpected linux metadata: sha=%q size=%d", sha, size)
	}
}

func TestSelectManifestAsset_WindowsFallback(t *testing.T) {
	manifest := `files:
  - url: Owlpost-0.1.50.exe
    sha512: generic
    size: 50
`
	_, sha, size, base := selectManifestAsset("latest.yml", manifest, "0.1.50")
	if base != "Owlpost-0.1.50.exe" {
		t.Fatalf("expected generic exe, got %q", base)
	}
	if sha != "generic" || size != 50 {
		t.Fatalf("unexpected generic exe metadata: sha=%q size=%d", sha, size)
	}
}

func TestSelectManifestAsset_EmptyManifestFallback(t *testing.T) {
	_, _, _, base := selectManifestAsset("latest.yml", "version: 0.1.50\n", "0.1.50")
	if base != "Owlpost-0.1.50-x64.exe" {
		t.Fatalf("expected windows fallback basename, got %q", base)
	}

	_, _, _, base = selectManifestAsset("latest-mac.yml", "version: 0.1.50\n", "0.1.50")
	if base != "Owlpost-0.1.50-arm64.dmg" {
		t.Fatalf("expected mac fallback basename, got %q", base)
	}
}
