package localworkspace

import "testing"

func TestHostFromResolvedURL(t *testing.T) {
	h, ok := HostFromResolvedURL("https://api.example.com:443/v1")
	if !ok || h != "api.example.com" {
		t.Fatalf("default https port: got %q %v", h, ok)
	}
	h, ok = HostFromResolvedURL("https://api.example.com:8443/v1")
	if !ok || h != "api.example.com:8443" {
		t.Fatalf("non-default port: got %q %v", h, ok)
	}
	h, ok = HostFromResolvedURL("https://[::1]:443/v1")
	if !ok || h != "[::1]" {
		t.Fatalf("ipv6 default port: got %q %v", h, ok)
	}
	h, ok = HostFromResolvedURL("api.example.com:443")
	if !ok || h != "api.example.com:443" {
		t.Fatalf("scheme-less port kept: got %q %v", h, ok)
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

	reqHeaderOnly := &SavedRequest{
		Name: "H", Method: "GET", URL: "https://api.example.com/v1",
		Headers: []HeaderKV{{Key: "Authorization", Value: "Bearer {{TOKEN}}"}},
	}
	if ok, reason := CheckImportedHostTrust(col, reqHeaderOnly, EnvConfig{}); !ok {
		t.Fatalf("header placeholder should not block a trusted host: %s", reason)
	}

	if ok, reason := AssertImportedExecutionHost(col, "https://api.example.com:443/v1"); !ok {
		t.Fatalf("explicit default port should match stored host: %s", reason)
	}
	if ok, _ := AssertImportedExecutionHost(col, "https://evil.example.com/x"); ok {
		t.Fatalf("expected agent-overridden host to be untrusted")
	}

	reqMissing := &SavedRequest{Name: "C", Method: "GET", URL: "{{missingHost}}/x"}
	if ok, reason := CheckImportedHostTrust(col, reqMissing, EnvConfig{}); ok {
		t.Fatalf("expected unresolved, got ok reason=%q", reason)
	}
	if reason := func() string { _, r := CheckImportedHostTrust(col, reqMissing, EnvConfig{}); return r }(); reason != "imported collection: host could not be resolved" {
		t.Fatalf("reason: %q", reason)
	}
}
