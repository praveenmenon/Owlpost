package localworkspace

import "testing"

func TestHostFromResolvedURL(t *testing.T) {
	h, ok := HostFromResolvedURL("https://api.example.com:443/v1")
	if !ok || h != "api.example.com:443" {
		t.Fatalf("got %q %v", h, ok)
	}
	h, ok = HostFromResolvedURL("{{baseUrl}}/x")
	if ok {
		t.Fatalf("expected unresolved, got %q", h)
	}
}

func TestCheckImportedHostTrust(t *testing.T) {
	col := &Collection{
		Name: "Imported",
		ImportedFrom: &ImportedFrom{
			SourceID:     "src",
			ExportedAt:   "t",
			TrustedHosts: []string{"api.example.com"},
		},
		Variables: map[string]string{"baseUrl": "https://api.example.com"},
	}
	reqTrusted := &SavedRequest{Name: "A", Method: "GET", URL: "{{baseUrl}}/v1"}
	if ok, reason := CheckImportedHostTrust(col, reqTrusted, EnvConfig{}); !ok {
		t.Fatalf("expected trusted: %s", reason)
	}

	reqOther := &SavedRequest{Name: "B", Method: "GET", URL: "https://evil.example.com/x"}
	if ok, reason := CheckImportedHostTrust(col, reqOther, EnvConfig{}); ok || reason == "" {
		t.Fatalf("expected untrusted other host, ok=%v reason=%q", ok, reason)
	}

	reqMissing := &SavedRequest{Name: "C", Method: "GET", URL: "{{missingHost}}/x"}
	if ok, reason := CheckImportedHostTrust(col, reqMissing, EnvConfig{}); ok {
		t.Fatalf("expected unresolved, got ok reason=%q", reason)
	}
	if reason := func() string { _, r := CheckImportedHostTrust(col, reqMissing, EnvConfig{}); return r }(); reason != "imported collection: host could not be resolved" {
		t.Fatalf("reason: %q", reason)
	}
}
