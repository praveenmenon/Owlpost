package runner

import (
	"encoding/json"
	"os"
	"testing"

	"github.com/praveenmenon/Owlpost/backend/internal/registry"
	"github.com/praveenmenon/Owlpost/backend/internal/types"
)

// phase0CharacterizationProto exercises enum, oneof, and google.protobuf.Timestamp for Task 1a snapshots.
const phase0CharacterizationProto = `syntax = "proto3";

package phase0.test;

import "google/protobuf/timestamp.proto";

enum Status {
  STATUS_UNSPECIFIED = 0;
  STATUS_ACTIVE = 1;
}

message Event {
  oneof payload {
    string text = 1;
    int32 code = 2;
  }
  Status status = 3;
  google.protobuf.Timestamp occurred_at = 4;
}

message SampleRequest {
  string id = 1;
  Event event = 2;
}
`

func setupPhase0CharacterizationRegistry(t *testing.T) *registry.Service {
	t.Helper()
	reg := registry.NewService()
	files := map[string][]byte{
		"phase0.proto": []byte(phase0CharacterizationProto),
	}
	if err := reg.RegisterFromVirtualFS(files); err != nil {
		t.Fatalf("register protos: %v", err)
	}
	return reg
}

func TestEncodeBody_DecodeBody_Phase0CharacterizationSnapshots(t *testing.T) {
	reg := setupPhase0CharacterizationRegistry(t)
	svc := NewService(reg)
	msgType := "phase0.test.SampleRequest"

	fields := []types.BodyField{
		{Path: "id", Value: "req-1"},
		{Path: "event.text", Value: "hello"},
		{Path: "event.status", Value: "STATUS_ACTIVE"},
		{Path: "event.occurred_at.seconds", Value: 6},
		{Path: "event.occurred_at.nanos", Value: 7},
	}

	encoded, err := svc.EncodeBody(msgType, fields)
	if err != nil {
		t.Fatalf("EncodeBody: %v", err)
	}
	if len(encoded) == 0 {
		t.Fatal("EncodeBody returned empty payload")
	}

	decoded, err := svc.DecodeBody(msgType, encoded)
	if err != nil {
		t.Fatalf("DecodeBody: %v", err)
	}

	const snapshotDir = "testdata/phase0_characterization"
	decodePath := snapshotDir + "/decode_snapshot.json"

	if os.Getenv("UPDATE_SNAPSHOTS") == "1" {
		_ = os.MkdirAll(snapshotDir, 0o755)
		decodeBytes, _ := json.MarshalIndent(map[string]string{"decoded": decoded}, "", "  ")
		_ = os.WriteFile(decodePath, decodeBytes, 0o644)
	}

	var goldenDecode map[string]string
	goldenDecodeBytes, err := os.ReadFile(decodePath)
	if err != nil {
		t.Fatalf("read decode golden (run with UPDATE_SNAPSHOTS=1): %v", err)
	}
	if err := json.Unmarshal(goldenDecodeBytes, &goldenDecode); err != nil {
		t.Fatalf("unmarshal decode golden: %v", err)
	}
	if goldenDecode["decoded"] != decoded {
		var wantAny, gotAny any
		if err := json.Unmarshal([]byte(goldenDecode["decoded"]), &wantAny); err != nil {
			t.Fatalf("unmarshal want decoded json: %v", err)
		}
		if err := json.Unmarshal([]byte(decoded), &gotAny); err != nil {
			t.Fatalf("unmarshal got decoded json: %v", err)
		}
		wantNorm, _ := json.Marshal(wantAny)
		gotNorm, _ := json.Marshal(gotAny)
		if string(wantNorm) != string(gotNorm) {
			t.Fatalf("decode snapshot mismatch:\nwant %s\ngot  %s", goldenDecode["decoded"], decoded)
		}
	}

	// Wire bytes may vary between encodes; decoded JSON must stay stable for the same fields.
	reEncoded, err := svc.EncodeBody(msgType, fields)
	if err != nil {
		t.Fatalf("re-encode: %v", err)
	}
	reDecoded, err := svc.DecodeBody(msgType, reEncoded)
	if err != nil {
		t.Fatalf("re-decode: %v", err)
	}
	if reDecoded != decoded {
		var firstAny, secondAny any
		_ = json.Unmarshal([]byte(decoded), &firstAny)
		_ = json.Unmarshal([]byte(reDecoded), &secondAny)
		firstNorm, _ := json.Marshal(firstAny)
		secondNorm, _ := json.Marshal(secondAny)
		if string(firstNorm) != string(secondNorm) {
			t.Fatalf("re-decode mismatch:\nfirst %s\nsecond %s", decoded, reDecoded)
		}
	}
}
