package localworkspace

import (
	"fmt"
	"net/http"
	"net/url"
	"strings"

	"github.com/praveenmenon/Owlpost/backend/internal/interpolate"
)

// HostFromResolvedURL extracts a canonical host from a filled-in URL or gRPC target.
// Default ports are dropped for http/ws (80) and https/wss (443) so the UI and the
// agent agree. IPv6 hosts are bracketed. A scheme-less target keeps an explicit port.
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
		port := u.Port()
		if port == defaultPort(u.Scheme) {
			port = ""
		}
		return formatHostPort(u.Hostname(), port), true
	}
	host := strings.SplitN(raw, "/", 2)[0]
	host = strings.TrimSpace(host)
	if host == "" || strings.Contains(host, "{{") {
		return "", false
	}
	return host, true
}

func defaultPort(scheme string) string {
	switch strings.ToLower(scheme) {
	case "http", "ws":
		return "80"
	case "https", "wss":
		return "443"
	default:
		return ""
	}
}

func formatHostPort(hostname, port string) string {
	if strings.Contains(hostname, ":") && !strings.HasPrefix(hostname, "[") {
		hostname = "[" + hostname + "]"
	}
	if port == "" {
		return hostname
	}
	return hostname + ":" + port
}

func hostIsTrusted(trusted []string, host string) bool {
	for _, t := range trusted {
		if strings.EqualFold(strings.TrimSpace(t), host) {
			return true
		}
	}
	return false
}

func hostAllowed(trusted []string, resolvedURL string) (bool, string) {
	host, ok := HostFromResolvedURL(resolvedURL)
	if !ok {
		return false, "imported collection: host could not be resolved"
	}
	if hostIsTrusted(trusted, host) {
		return true, ""
	}
	return false, "imported collection: host not yet trusted"
}

// CheckImportedHostTrust is the pre-execution summary check. It only looks at
// placeholders in the URL, so a trusted literal host stays invocable when a
// header or body still needs an agent-supplied value.
func CheckImportedHostTrust(col *Collection, req *SavedRequest, cfg EnvConfig) (bool, string) {
	if col == nil || col.ImportedFrom == nil {
		return true, ""
	}
	if req == nil {
		return false, "imported collection: host could not be resolved"
	}
	rawURL := strings.TrimSpace(req.URL)
	if rawURL == "" {
		return false, "imported collection: host could not be resolved"
	}
	res := ResolveOrAsk(col, req, cfg)
	for _, name := range extractVarNames(rawURL) {
		if _, ok := res.DiskResolved[name]; !ok {
			return false, "imported collection: host could not be resolved"
		}
	}
	resolved := interpolate.String(rawURL, res.DiskResolved)
	return hostAllowed(col.ImportedFrom.TrustedHosts, resolved)
}

// AssertImportedExecutionHost checks the URL that will actually be sent,
// after agent variables have been merged.
func AssertImportedExecutionHost(col *Collection, resolvedURL string) (bool, string) {
	if col == nil || col.ImportedFrom == nil {
		return true, ""
	}
	return hostAllowed(col.ImportedFrom.TrustedHosts, resolvedURL)
}

// RedirectChecker refuses redirects whose host is not on the imported allowlist.
// A nil func is not used; callers pass this only for imported collections.
func RedirectChecker(hosts []string) func(*http.Request, []*http.Request) error {
	allowed := append([]string(nil), hosts...)
	return func(req *http.Request, via []*http.Request) error {
		if len(via) >= 10 {
			return fmt.Errorf("stopped after 10 redirects")
		}
		ok, reason := hostAllowed(allowed, req.URL.String())
		if !ok {
			if reason == "imported collection: host not yet trusted" {
				return fmt.Errorf("imported collection: redirect host not trusted")
			}
			return fmt.Errorf("%s", reason)
		}
		return nil
	}
}
