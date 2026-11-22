package localworkspace

import (
	"net/url"
	"strings"

	"github.com/praveenmenon/Owlpost/backend/internal/interpolate"
)

// HostFromResolvedURL extracts hostname or hostname:port from a filled-in URL or gRPC target.
func HostFromResolvedURL(resolved string) (string, bool) {
	raw := strings.TrimSpace(resolved)
	if raw == "" || strings.Contains(raw, "{{") {
		return "", false
	}
	if strings.Contains(raw, "://") {
		u, err := url.Parse(raw)
		if err != nil || u.Hostname() == "" {
			return "", false
		}
		if u.Port() != "" {
			return u.Hostname() + ":" + u.Port(), true
		}
		return u.Hostname(), true
	}
	host := strings.SplitN(raw, "/", 2)[0]
	host = strings.TrimSpace(host)
	if host == "" || strings.Contains(host, "{{") {
		return "", false
	}
	return host, true
}

// CheckImportedHostTrust returns ok=false with a reason when an imported collection
// must not be invoked for this request's resolved host.
func CheckImportedHostTrust(col *Collection, req *SavedRequest, cfg EnvConfig) (bool, string) {
	if col == nil || col.ImportedFrom == nil {
		return true, ""
	}
	res := ResolveOrAsk(col, req, cfg)
	if len(res.RequiredInputs) > 0 {
		return false, "imported collection: host could not be resolved"
	}
	merged, err := FinalizeVariables(res, nil)
	if err != nil {
		return false, "imported collection: host could not be resolved"
	}
	rawURL := strings.TrimSpace(req.URL)
	if rawURL == "" {
		return false, "imported collection: host could not be resolved"
	}
	resolved := interpolate.String(rawURL, merged)
	host, ok := HostFromResolvedURL(resolved)
	if !ok {
		return false, "imported collection: host could not be resolved"
	}
	for _, t := range col.ImportedFrom.TrustedHosts {
		if strings.EqualFold(strings.TrimSpace(t), host) {
			return true, ""
		}
	}
	return false, "imported collection: host not yet trusted"
}
