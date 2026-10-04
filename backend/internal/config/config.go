package config

import (
	"fmt"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/joho/godotenv"
	"github.com/ulule/limiter/v3"
)

// Config holds all configuration for the application
type Config struct {
	// Server configuration
	Port string
	Mode string

	// Database configuration
	DatabaseURL         string
	MigrationTimeout    time.Duration // bounded time for startup migrations; 0 = default

	// Auth0 configuration
	Auth0Domain       string
	Auth0ClientID     string
	Auth0ClientSecret string
	// Auth0CallbackURL  string

	// Session configuration
	SessionSecret string

	// CORS configuration
	CORSAllowedOrigins []string

	// App configuration
	AppURL string

	// Canny SSO configuration
	CannySSOSecret string

	// Rate limiting (Redis + limits)
	RedisURL           string // e.g. redis://host:6379 or rediss://host:6379; empty = in-memory store
	RedisIAMAuth       bool   // use GCP IAM access token as Redis AUTH (Memorystore IAM auth); requires TLS
	RedisCACert        string // PEM-encoded CA cert for Redis TLS (optional; e.g. from Secret Manager)
	RedisCACertPath    string // path to CA cert file (optional; overridden by RedisCACert if both set)
	RateLimitGlobal    string // e.g. 250-M (250 per minute); default 250-M
	RateLimitAuth      string // e.g. 20-M; default 20-M
	RateLimitExpensive string // e.g. 50-M; default 50-M
}

// preferEnv returns a if non-empty, otherwise b (so explicit shell env wins over file/default).
func preferEnv(a, b string) string {
	if strings.TrimSpace(a) != "" {
		return a
	}
	return b
}

// Load loads configuration from environment variables and config files
func Load() (*Config, error) {
	// Preserve rate limit env vars set by shell before Overload overwrites them
	preRateLimitGlobal := os.Getenv("RATE_LIMIT_GLOBAL")
	preRateLimitAuth := os.Getenv("RATE_LIMIT_AUTH")
	preRateLimitExpensive := os.Getenv("RATE_LIMIT_EXPENSIVE")

	// Load environment from config files (dev convenience) - only in development
	if os.Getenv("GIN_MODE") != "release" {
		_ = godotenv.Overload("etc/config/config.dev.env")
		_ = godotenv.Overload("../etc/config/config.dev.env")
	}

	config := &Config{
		Port:              getEnv("PORT", "8080"),
		Mode:              getEnv("GIN_MODE", "debug"),
		DatabaseURL:       getEnv("DATABASE_URL", ""),
		MigrationTimeout:  migrationTimeoutFromEnv(),
		Auth0Domain:       getEnv("AUTH0_DOMAIN", ""),
		Auth0ClientID:     getEnv("AUTH0_CLIENT_ID", ""),
		Auth0ClientSecret: getEnv("AUTH0_CLIENT_SECRET", ""),
		// Auth0CallbackURL:   getEnv("AUTH0_CALLBACK_URL", ""),
		SessionSecret:      getEnv("SESSION_SECRET", ""),
		CORSAllowedOrigins: getStringSliceEnv("CORS_ALLOWED_ORIGINS", []string{"http://localhost:3000"}),
		AppURL:              getEnv("APP_URL", "http://localhost:3000"),
		CannySSOSecret:      getEnv("CANNY_SSO_SECRET", ""),
		RedisURL:            getEnv("REDIS_URL", ""),
		RedisIAMAuth:        getBoolEnv("REDIS_IAM_AUTH", false),
		RedisCACert:         getEnv("REDIS_CA_CERT", ""),
		RedisCACertPath:     getEnv("REDIS_CA_CERT_PATH", ""),
		RateLimitGlobal:     preferEnv(preRateLimitGlobal, getEnv("RATE_LIMIT_GLOBAL", "500-M")),
		RateLimitAuth:       preferEnv(preRateLimitAuth, getEnv("RATE_LIMIT_AUTH", "20-M")),
		RateLimitExpensive:  preferEnv(preRateLimitExpensive, getEnv("RATE_LIMIT_EXPENSIVE", "200-M")),
	}

	// Validate required configuration
	if err := config.Validate(); err != nil {
		return nil, fmt.Errorf("configuration validation failed: %w", err)
	}

	return config, nil
}

// Validate checks if required configuration is present
func (c *Config) Validate() error {
	if c.Auth0Domain == "" {
		return fmt.Errorf("AUTH0_DOMAIN is required")
	}
	if c.Auth0ClientID == "" {
		return fmt.Errorf("AUTH0_CLIENT_ID is required")
	}
	if c.Auth0ClientSecret == "" {
		return fmt.Errorf("AUTH0_CLIENT_SECRET is required")
	}
	// if c.Auth0CallbackURL == "" {
	// 	return fmt.Errorf("AUTH0_CALLBACK_URL is required")
	// }
	if c.SessionSecret == "" {
		return fmt.Errorf("SESSION_SECRET is required")
	}
	// Validate rate limit format (limit-period, e.g. 250-M)
	if _, err := limiter.NewRateFromFormatted(c.RateLimitGlobal); err != nil {
		return fmt.Errorf("invalid RATE_LIMIT_GLOBAL %q: %w", c.RateLimitGlobal, err)
	}
	if _, err := limiter.NewRateFromFormatted(c.RateLimitAuth); err != nil {
		return fmt.Errorf("invalid RATE_LIMIT_AUTH %q: %w", c.RateLimitAuth, err)
	}
	if _, err := limiter.NewRateFromFormatted(c.RateLimitExpensive); err != nil {
		return fmt.Errorf("invalid RATE_LIMIT_EXPENSIVE %q: %w", c.RateLimitExpensive, err)
	}
	if c.RedisIAMAuth {
		if strings.TrimSpace(c.RedisURL) == "" {
			return fmt.Errorf("REDIS_IAM_AUTH requires REDIS_URL to be set")
		}
		if c.RedisCACert == "" && c.RedisCACertPath == "" {
			return fmt.Errorf("REDIS_IAM_AUTH requires REDIS_CA_CERT or REDIS_CA_CERT_PATH for TLS")
		}
		if !strings.HasPrefix(strings.TrimSpace(c.RedisURL), "rediss://") {
			return fmt.Errorf("REDIS_IAM_AUTH requires rediss:// URL scheme")
		}
	}
	return nil
}

// IsProduction returns true if running in production mode
func (c *Config) IsProduction() bool {
	return c.Mode == "release"
}

// IsDevelopment returns true if running in development mode
func (c *Config) IsDevelopment() bool {
	return c.Mode == "debug"
}

// ParseRateLimitRates returns parsed limiter.Rate values for global, auth, and expensive limiters.
// Config must have been validated (Validate() already ensures these parse).
func (c *Config) ParseRateLimitRates() (global, auth, expensive limiter.Rate, err error) {
	global, err = limiter.NewRateFromFormatted(c.RateLimitGlobal)
	if err != nil {
		return limiter.Rate{}, limiter.Rate{}, limiter.Rate{}, fmt.Errorf("RATE_LIMIT_GLOBAL: %w", err)
	}
	// Ensure global limit has a reasonable floor (500/min) for normal non-exempt traffic.
	const minGlobalLimit = 500
	if global.Limit < minGlobalLimit {
		global.Limit = minGlobalLimit
	}
	auth, err = limiter.NewRateFromFormatted(c.RateLimitAuth)
	if err != nil {
		return limiter.Rate{}, limiter.Rate{}, limiter.Rate{}, fmt.Errorf("RATE_LIMIT_AUTH: %w", err)
	}
	expensive, err = limiter.NewRateFromFormatted(c.RateLimitExpensive)
	if err != nil {
		return limiter.Rate{}, limiter.Rate{}, limiter.Rate{}, fmt.Errorf("RATE_LIMIT_EXPENSIVE: %w", err)
	}
	// Ensure expensive limit is at least 10/min for expensive endpoints (run, encode, decode, proto register/validate).
	const minExpensiveLimit = 10
	if expensive.Limit < minExpensiveLimit {
		expensive.Limit = minExpensiveLimit
	}
	return global, auth, expensive, nil
}

// GetDatabaseDSN returns the database DSN, preferring DATABASE_URL over DB_DSN
func (c *Config) GetDatabaseDSN() string {
	if c.DatabaseURL != "" {
		return c.DatabaseURL
	}
	return getEnv("DB_DSN", "")
}

// getEnv gets an environment variable with a default value
func getEnv(key, defaultValue string) string {
	if value := os.Getenv(key); value != "" {
		return value
	}
	return defaultValue
}

// getStringSliceEnv gets a comma-separated environment variable as a string slice
func getStringSliceEnv(key string, defaultValue []string) []string {
	value := os.Getenv(key)
	if value == "" {
		return defaultValue
	}

	// Split by comma and trim whitespace
	parts := strings.Split(value, ",")
	result := make([]string, 0, len(parts))
	for _, part := range parts {
		if trimmed := strings.TrimSpace(part); trimmed != "" {
			result = append(result, trimmed)
		}
	}

	if len(result) == 0 {
		return defaultValue
	}
	return result
}

// getBoolEnv gets a boolean environment variable
func getBoolEnv(key string, defaultValue bool) bool {
	value := os.Getenv(key)
	if value == "" {
		return defaultValue
	}

	boolValue, err := strconv.ParseBool(value)
	if err != nil {
		return defaultValue
	}
	return boolValue
}

// getIntEnv gets an integer environment variable
func getIntEnv(key string, defaultValue int) int {
	value := os.Getenv(key)
	if value == "" {
		return defaultValue
	}

	intValue, err := strconv.Atoi(value)
	if err != nil {
		return defaultValue
	}
	return intValue
}

func migrationTimeoutFromEnv() time.Duration {
	const defaultSeconds = 60
	seconds := getIntEnv("MIGRATION_TIMEOUT_SECONDS", defaultSeconds)
	if seconds <= 0 {
		seconds = defaultSeconds
	}
	return time.Duration(seconds) * time.Second
}
