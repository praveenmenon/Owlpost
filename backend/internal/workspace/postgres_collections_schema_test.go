package workspace

import (
	"context"
	"errors"
	"sync/atomic"
	"testing"
	"time"

	"github.com/rs/zerolog"
	"golang.org/x/sync/singleflight"
)

func TestCheckSchemaColumnRetriesAfterMiss(t *testing.T) {
	var sf singleflight.Group
	var sticky atomic.Bool
	var calls atomic.Int32
	logger := zerolog.Nop()

	probe := func(context.Context) (bool, error) {
		n := calls.Add(1)
		return n >= 3, nil
	}

	if checkSchemaColumn(&sf, "is_sample", &sticky, probe, logger, "collections.is_sample") {
		t.Fatal("expected false before column exists")
	}
	if calls.Load() != 1 {
		t.Fatalf("expected 1 probe after first miss, got %d", calls.Load())
	}

	if checkSchemaColumn(&sf, "is_sample", &sticky, probe, logger, "collections.is_sample") {
		t.Fatal("expected false on second miss")
	}
	if calls.Load() != 2 {
		t.Fatalf("expected 2 probes after second miss, got %d", calls.Load())
	}

	if !checkSchemaColumn(&sf, "is_sample", &sticky, probe, logger, "collections.is_sample") {
		t.Fatal("expected true once column appears")
	}
	if calls.Load() != 3 {
		t.Fatalf("expected 3 probes before sticky hit, got %d", calls.Load())
	}

	if !checkSchemaColumn(&sf, "is_sample", &sticky, probe, logger, "collections.is_sample") {
		t.Fatal("expected sticky true without another probe")
	}
	if calls.Load() != 3 {
		t.Fatalf("expected no further probes after sticky hit, got %d", calls.Load())
	}
}

func TestCheckSchemaColumnRetriesAfterProbeError(t *testing.T) {
	var sf singleflight.Group
	var sticky atomic.Bool
	var calls atomic.Int32
	logger := zerolog.Nop()

	probe := func(context.Context) (bool, error) {
		n := calls.Add(1)
		if n == 1 {
			return false, errors.New("transient probe failure")
		}
		return true, nil
	}

	if checkSchemaColumn(&sf, "is_sample", &sticky, probe, logger, "collections.is_sample") {
		t.Fatal("expected false when probe errors")
	}
	if sticky.Load() {
		t.Fatal("probe errors must not stick as positive capability")
	}

	if !checkSchemaColumn(&sf, "is_sample", &sticky, probe, logger, "collections.is_sample") {
		t.Fatal("expected retry after probe error to discover column")
	}
	if calls.Load() != 2 {
		t.Fatalf("expected 2 probes (error then success), got %d", calls.Load())
	}
}

func TestCheckSchemaColumnCoalescesConcurrentMissProbes(t *testing.T) {
	var sf singleflight.Group
	var sticky atomic.Bool
	var calls atomic.Int32
	start := make(chan struct{})
	logger := zerolog.Nop()

	probe := func(context.Context) (bool, error) {
		calls.Add(1)
		<-start
		return false, nil
	}

	const waiters = 8
	results := make(chan bool, waiters)
	for range waiters {
		go func() {
			results <- checkSchemaColumn(&sf, "is_sample", &sticky, probe, logger, "collections.is_sample")
		}()
	}

	deadline := time.After(2 * time.Second)
	select {
	case <-deadline:
		t.Fatal("timed out waiting for concurrent probe to start")
	case <-time.After(50 * time.Millisecond):
	}

	if got := calls.Load(); got != 1 {
		t.Fatalf("expected 1 in-flight probe, got %d", got)
	}

	close(start)

	for range waiters {
		select {
		case got := <-results:
			if got {
				t.Fatal("expected concurrent waiters to observe miss")
			}
		case <-deadline:
			t.Fatal("timed out waiting for concurrent probe results")
		}
	}
}
