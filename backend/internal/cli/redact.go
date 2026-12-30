package cli

import (
	"crypto/x509"
	"fmt"
	"net"
	"net/url"
	"regexp"
	"sort"
	"strings"

	"github.com/praveenmenon/Owlpost/backend/internal/runner"
)

var placeholderRe = regexp.MustCompile(`\{\{\s*[^{}]+?\s*\}\}`)

func maskValues(msg string, vars map[string]string) string {
	if msg == "" || len(vars) == 0 {
		return msg
	}
	values := make([]string, 0, len(vars))
	seen := map[string]bool{}
	for _, v := range vars {
		if v == "" || seen[v] {
			continue
		}
		seen[v] = true
		values = append(values, v)
	}
	sort.Slice(values, func(i, j int) bool {
		if len(values[i]) != len(values[j]) {
			return len(values[i]) > len(values[j])
		}
		return values[i] < values[j]
	})
	for _, v := range values {
		msg = strings.ReplaceAll(msg, v, "***")
	}
	return msg
}

func isAuthHeader(k string) bool {
	switch strings.ToLower(strings.TrimSpace(k)) {
	case "authorization", "proxy-authorization":
		return true
	}
	return false
}

func literalAuthWarnings(metadata map[string]string) []string {
	var out []string
	for k, v := range metadata {
		if !isAuthHeader(k) || strings.TrimSpace(v) == "" {
			continue
		}
		if placeholderRe.MatchString(v) {
			continue
		}
		out = append(out, fmt.Sprintf("metadata %s holds a literal value", k))
	}
	sort.Strings(out)
	return out
}

func hasAuthMetadata(metadata map[string]string) bool {
	for k, v := range metadata {
		if isAuthHeader(k) && strings.TrimSpace(v) != "" {
			return true
		}
	}
	return false
}

func checkPlaintextAuth(target string, metadata map[string]string, allow bool) error {
	if allow || !strings.HasPrefix(target, "http://") || !hasAuthMetadata(metadata) {
		return nil
	}
	host, err := targetHostname(target)
	if err != nil {
		return err
	}
	if isLoopbackHost(host) {
		return nil
	}
	return fmt.Errorf("refusing to send auth metadata over plaintext to %s (use --allow-plaintext)", host)
}

func targetHostname(target string) (string, error) {
	u, err := url.Parse(target)
	if err != nil {
		return "", fmt.Errorf("invalid target: %w", err)
	}
	host := u.Hostname()
	if host == "" {
		return "", fmt.Errorf("target has no host")
	}
	return host, nil
}

func isLoopbackHost(host string) bool {
	h := strings.Trim(host, "[]")
	if strings.EqualFold(h, "localhost") {
		return true
	}
	ip := net.ParseIP(h)
	return ip != nil && ip.IsLoopback()
}

func tlsSettings(target, cacertPath string) (runner.TLSSettings, error) {
	enabled := strings.HasPrefix(target, "https://")
	if cacertPath == "" {
		return runner.TLSSettings{Enabled: enabled}, nil
	}
	if !enabled {
		return runner.TLSSettings{}, fmt.Errorf("--cacert requires an https:// target")
	}
	pem, err := readCapped(cacertPath, maxCACertBytes)
	if err != nil {
		return runner.TLSSettings{}, fmt.Errorf("cacert: %w", err)
	}
	if len(pem) == 0 {
		return runner.TLSSettings{}, fmt.Errorf("cacert: empty file")
	}
	if !x509.NewCertPool().AppendCertsFromPEM(pem) {
		return runner.TLSSettings{}, fmt.Errorf("cacert: failed to parse CA certificate")
	}
	return runner.TLSSettings{Enabled: true, CACertPEM: pem}, nil
}
