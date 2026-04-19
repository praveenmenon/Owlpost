package redisclient

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"net/url"
	"os"
	"strings"
	"sync"
	"time"

	"github.com/praveenmenon/Owlpost/backend/internal/config"
	"github.com/redis/go-redis/v9"
	"github.com/rs/zerolog"
	"golang.org/x/oauth2"
	"golang.org/x/oauth2/google"
)

const iamRefreshInterval = 5 * time.Minute

// IAMTokenRefresher holds a GCP OAuth2 token source and cached token, refreshed in the background.
type IAMTokenRefresher struct {
	source   oauth2.TokenSource
	mu       sync.RWMutex
	token    *oauth2.Token
	lastErr  error
	stop     chan struct{}
	stopped  chan struct{}
	stopOnce sync.Once
	logger   zerolog.Logger
	interval time.Duration
}

// NewIAMTokenRefresher creates a refresher that uses Application Default Credentials (ADC).
// On Cloud Run, ADC uses the runtime service account via the metadata server.
func NewIAMTokenRefresher(ctx context.Context, logger zerolog.Logger) (*IAMTokenRefresher, error) {
	source, err := google.DefaultTokenSource(ctx, "https://www.googleapis.com/auth/cloud-platform")
	if err != nil {
		return nil, err
	}
	token, err := source.Token()
	if err != nil {
		return nil, err
	}
	r := &IAMTokenRefresher{
		source:   source,
		token:    token,
		stop:     make(chan struct{}),
		stopped:  make(chan struct{}),
		logger:   logger,
		interval: iamRefreshInterval,
	}
	go r.run(ctx)
	return r, nil
}

func (r *IAMTokenRefresher) run(ctx context.Context) {
	defer close(r.stopped)
	ticker := time.NewTicker(r.interval)
	defer ticker.Stop()
	for {
		select {
		case <-r.stop:
			return
		case <-ctx.Done():
			return
		case <-ticker.C:
			r.refresh()
		}
	}
}

func (r *IAMTokenRefresher) refresh() {
	token, err := r.source.Token()
	r.mu.Lock()
	defer r.mu.Unlock()
	if err != nil {
		r.lastErr = err
		r.logger.Warn().Err(err).Msg("IAM token refresh failed; using cached token until next cycle")
		return
	}
	r.token = token
	r.lastErr = nil
	r.logger.Debug().Msg("IAM token refreshed for Redis")
}

// Token returns the current access token for Redis AUTH. Empty if refresh never succeeded.
func (r *IAMTokenRefresher) Token() (accessToken string) {
	r.mu.RLock()
	defer r.mu.RUnlock()
	if r.token != nil {
		return r.token.AccessToken
	}
	return ""
}

// Stop stops the background refresh goroutine. Idempotent; safe to call multiple times.
func (r *IAMTokenRefresher) Stop() {
	r.stopOnce.Do(func() {
		close(r.stop)
		<-r.stopped
	})
}

// CredentialsProvider returns a go-redis CredentialsProvider that uses the refresher.
// Username "default" and password = GCP access token, per Memorystore IAM auth.
func (r *IAMTokenRefresher) CredentialsProvider() func() (string, string) {
	return func() (string, string) {
		return "default", r.Token()
	}
}

// buildTLSConfig creates a tls.Config with RootCAs from cfg (PEM or file path).
// serverName is used for TLS ServerNameIndication.
func buildTLSConfig(cfg *config.Config, serverName string) (*tls.Config, error) {
	var pem []byte
	if cfg.RedisCACert != "" {
		pem = []byte(cfg.RedisCACert)
	} else if cfg.RedisCACertPath != "" {
		var err error
		pem, err = os.ReadFile(cfg.RedisCACertPath)
		if err != nil {
			return nil, err
		}
	} else {
		return nil, nil
	}
	pool := x509.NewCertPool()
	if !pool.AppendCertsFromPEM(pem) {
		return nil, errNoCACerts
	}
	return &tls.Config{
		RootCAs:    pool,
		ServerName: serverName,
		MinVersion: tls.VersionTLS12,
	}, nil
}

var errNoCACerts = &errRedisConfig{msg: "no CA certs found in REDIS_CA_CERT or REDIS_CA_CERT_PATH"}

type errRedisConfig struct{ msg string }

func (e *errRedisConfig) Error() string { return e.msg }

// parseRedisHostPort returns host, port, useTLS from a redis:// or rediss:// URL.
func parseRedisHostPort(redisURL string) (host, port string, useTLS bool, err error) {
	u, err := url.Parse(strings.TrimSpace(redisURL))
	if err != nil {
		return "", "", false, err
	}
	switch u.Scheme {
	case "redis":
		useTLS = false
	case "rediss":
		useTLS = true
	default:
		return "", "", false, &errRedisConfig{msg: "REDIS_URL must use redis:// or rediss://"}
	}
	host = u.Hostname()
	port = u.Port()

	if host == "" {
		host = "localhost"
	}
	if port == "" {
		port = "6379"
	}
	return host, port, useTLS, nil
}

// Options builds redis.Options from config. When RedisIAMAuth is true, it also creates
// an IAM token refresher and sets CredentialsProvider; the caller must call cleanup to stop it.
func Options(ctx context.Context, cfg *config.Config, logger zerolog.Logger) (opts *redis.Options, cleanup func(), err error) {
	redisURL := strings.TrimSpace(cfg.RedisURL)
	if redisURL == "" {
		return nil, func() {}, nil
	}

	// Parse URL first to capture DB, timeouts, and other options consistently for both IAM and non-IAM.
	parsed, err := redis.ParseURL(redisURL)
	if err != nil {
		return nil, nil, err
	}

	// Extract host for TLS ServerName (needed for custom CA cert).
	host, _, useTLS, err := parseRedisHostPort(redisURL)
	if err != nil {
		return nil, nil, err
	}

	// Start with parsed options and apply our defaults where not specified.
	opts = parsed
	if opts.DialTimeout == 0 {
		opts.DialTimeout = 5 * time.Second
	}
	if opts.ReadTimeout == 0 {
		opts.ReadTimeout = 3 * time.Second
	}
	if opts.WriteTimeout == 0 {
		opts.WriteTimeout = 3 * time.Second
	}
	if opts.PoolSize == 0 {
		opts.PoolSize = 10
	}

	if cfg.RedisIAMAuth {
		// IAM auth: override TLSConfig with custom CA and set CredentialsProvider.
		tlsConfig, err := buildTLSConfig(cfg, host)
		if err != nil {
			return nil, nil, err
		}
		opts.TLSConfig = tlsConfig
		// Clear static credentials; IAM uses dynamic token via CredentialsProvider.
		opts.Username = ""
		opts.Password = ""
		refresher, err := NewIAMTokenRefresher(ctx, logger)
		if err != nil {
			return nil, nil, err
		}
		opts.CredentialsProvider = refresher.CredentialsProvider()
		return opts, func() { refresher.Stop() }, nil
	}

	// Non-IAM: use parsed credentials; optionally override TLS with custom CA.
	if useTLS && (cfg.RedisCACert != "" || cfg.RedisCACertPath != "") {
		tlsConfig, err := buildTLSConfig(cfg, host)
		if err != nil {
			return nil, nil, err
		}
		opts.TLSConfig = tlsConfig
	}
	return opts, func() {}, nil
}
