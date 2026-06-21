package httpapi

import (
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/praveenmenon/Owlpost/backend/internal/config"
	"github.com/gin-gonic/gin"
	"github.com/rs/zerolog"
	"github.com/ulule/limiter/v3"
	ginmiddleware "github.com/ulule/limiter/v3/drivers/middleware/gin"
)

// supportPathPrefixes defines (method, path prefix) pairs that skip the global rate limit (read-only or app-initiated).
var supportPathPrefixes = []struct {
	method string
	prefix string
}{
	{http.MethodGet, "/health"},
	{http.MethodGet, "/ready"},
	{http.MethodGet, "/me"},
	// /login, /callback, /logout are NOT support paths; they use the global rate limit to prevent brute-force and abuse.
	{http.MethodGet, "/api/registry/"},
	{http.MethodGet, "/api/collections"},
	{http.MethodGet, "/api/protobufs"},
	{http.MethodGet, "/api/environments"},
	{http.MethodGet, "/api/preferences"},
	{http.MethodGet, "/api/releases/"},
	{http.MethodGet, "/api/desktop-updates/"},
	{http.MethodHead, "/api/desktop-updates/"},
	{http.MethodGet, "/api/canny/"},
}

// isSupportPath returns true when the request should skip the global rate limit (support path).
func isSupportPath(method, path string) bool {
	path = strings.TrimSuffix(path, "/")
	if path == "" {
		path = "/"
	} else if path != "/" && !strings.HasPrefix(path, "/") {
		path = "/" + path
	}
	for _, p := range supportPathPrefixes {
		if p.method != method {
			continue
		}
		if strings.HasSuffix(p.prefix, "/") {
			if path == strings.TrimSuffix(p.prefix, "/") || strings.HasPrefix(path, p.prefix) {
				return true
			}
		} else {
			if path == p.prefix || strings.HasPrefix(path, p.prefix+"/") {
				return true
			}
		}
	}
	return false
}

// Paths that use the expensive rate limit (POST only). Run, encode/decode, and proto management.
var expensivePaths = map[string]struct{}{
	"/api/run":                          {},
	"/api/demo/grpc/client-stream":      {},
	"/api/demo/grpc/server-stream":      {},
	"/api/demo/grpc/bidi-chunk":         {},
	"/api/encode":                       {},
	"/api/decode":                       {},
	"/api/protobufs/register":           {},
	"/api/protobufs/register/upload":   {},
	"/api/protobufs/register/collection": {},
	"/api/protobufs/validate":          {},
}

// RateLimitMiddlewares holds the three rate limit handlers.
type RateLimitMiddlewares struct {
	Global    gin.HandlerFunc
	Auth      gin.HandlerFunc
	Expensive gin.HandlerFunc
}

// NewRateLimitMiddlewares builds global, auth, and expensive rate limit middlewares.
// If store is nil, all middlewares are no-op (c.Next() only).
func NewRateLimitMiddlewares(store limiter.Store, cfg *config.Config, logger zerolog.Logger) (*RateLimitMiddlewares, error) {
	if store == nil {
		return &RateLimitMiddlewares{
			Global:    func(c *gin.Context) { c.Next() },
			Auth:      func(c *gin.Context) { c.Next() },
			Expensive: func(c *gin.Context) { c.Next() },
		}, nil
	}

	globalRate, authRate, expensiveRate, err := cfg.ParseRateLimitRates()
	if err != nil {
		return nil, err
	}

	// Only trust X-Forwarded-For/X-Real-IP when behind a trusted proxy (e.g. Cloud Run in production).
	// Otherwise clients could spoof headers and bypass IP-based rate limits.
	opts := []limiter.Option{}
	if cfg.IsProduction() {
		opts = append(opts, limiter.WithTrustForwardHeader(true))
	}

	globalLimiter := limiter.New(store, globalRate, opts...)
	authLimiter := limiter.New(store, authRate, opts...)
	expensiveLimiter := limiter.New(store, expensiveRate, opts...)

	limitReached := func(instance *limiter.Limiter, kind string, rate limiter.Rate) ginmiddleware.LimitReachedHandler {
		fallbackRetryAfter := int64(rate.Period.Seconds())
		if fallbackRetryAfter <= 0 {
			fallbackRetryAfter = 60
		}
		return func(c *gin.Context) {
			key := instance.GetIPKey(c.Request)
			ctx, err := instance.Peek(c.Request.Context(), key)
			var retryAfter int64
			if err != nil {
				logger.Warn().Err(err).Str("kind", kind).Msg("rate limiter peek failed; using conservative retry-after")
				retryAfter = fallbackRetryAfter
			} else {
				retryAfter = ctx.Reset - time.Now().Unix()
				if retryAfter < 0 {
					retryAfter = 0
				}
			}
			logger.Info().
				Str("kind", kind).
				Str("path", c.Request.URL.Path).
				Int64("retry_after", retryAfter).
				Msg("rate_limit_exceeded")
			c.Header("Retry-After", strconv.FormatInt(retryAfter, 10))
			c.AbortWithStatusJSON(http.StatusTooManyRequests, gin.H{
				"error":               "rate_limit_exceeded",
				"retry_after_seconds": retryAfter,
				"limit_kind":          kind,
			})
		}
	}

	globalMiddlewareInstance := ginmiddleware.NewMiddleware(globalLimiter,
		ginmiddleware.WithLimitReachedHandler(limitReached(globalLimiter, "global", globalRate)),
	)
	globalMiddleware := func(c *gin.Context) {
		if isSupportPath(c.Request.Method, c.Request.URL.Path) {
			c.Next()
			return
		}
		globalMiddlewareInstance(c)
	}
	authMiddleware := ginmiddleware.NewMiddleware(authLimiter,
		ginmiddleware.WithLimitReachedHandler(limitReached(authLimiter, "auth", authRate)),
	)
	expensiveMiddlewareInstance := ginmiddleware.NewMiddleware(expensiveLimiter,
		ginmiddleware.WithLimitReachedHandler(limitReached(expensiveLimiter, "expensive", expensiveRate)),
	)

	expensiveMiddleware := func(c *gin.Context) {
		if c.Request.Method != http.MethodPost {
			c.Next()
			return
		}
		path := strings.TrimSuffix(c.Request.URL.Path, "/")
		if _, ok := expensivePaths[path]; !ok {
			c.Next()
			return
		}
		expensiveMiddlewareInstance(c)
	}

	return &RateLimitMiddlewares{
		Global:    globalMiddleware,
		Auth:      authMiddleware,
		Expensive: expensiveMiddleware,
	}, nil
}
