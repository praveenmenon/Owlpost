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

	// Wait for TTL to expire
	time.Sleep(100 * time.Millisecond)

	if _, ok := getManifestCache(key); ok {
		t.Error("expected cache miss after TTL expiry, got hit")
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
	// If we get here without a race condition panic, the test passes.
	// Run with: go test -race ./backend/internal/httpapi/...
}
