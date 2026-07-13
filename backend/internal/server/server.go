package server

import (
	"context"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/praveenmenon/Owlpost/backend/internal/config"
	"github.com/praveenmenon/Owlpost/backend/internal/httpapi"
	"github.com/praveenmenon/Owlpost/backend/internal/database/integration"
	"github.com/praveenmenon/Owlpost/backend/internal/dbmigrate"
	"github.com/praveenmenon/Owlpost/backend/internal/redisclient"
	"github.com/praveenmenon/Owlpost/backend/internal/registry"
	"github.com/praveenmenon/Owlpost/backend/internal/runner"
	"github.com/praveenmenon/Owlpost/backend/internal/store"
	"github.com/praveenmenon/Owlpost/backend/internal/workspace"
	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/redis/go-redis/v9"
	"github.com/rs/zerolog"
	"github.com/ulule/limiter/v3"
	"github.com/ulule/limiter/v3/drivers/store/memory"
	redisstore "github.com/ulule/limiter/v3/drivers/store/redis"
)

// Server represents the HTTP server
type Server struct {
	config *config.Config
	logger zerolog.Logger

	server *http.Server
	pool   *pgxpool.Pool

	// rateLimitCleanup closes Redis client when using Redis store; no-op when using memory store.
	// Wrapped in rateLimitOnce so cleanup runs exactly once (avoids double-close panic if both
	// waitForShutdown and Stop run, or Stop is called multiple times).
	rateLimitCleanup func()
	rateLimitOnce    sync.Once

	// root ctx for the process; cancelled on shutdown
	ctx    context.Context
	cancel context.CancelFunc
}

// New creates a new server instance
func New(cfg *config.Config, logger zerolog.Logger) *Server {
	return &Server{
		config: cfg,
		logger: logger,
	}
}

// Start initializes and starts the server
func (s *Server) Start() error {
	// Root context for the server lifecycle
	s.ctx, s.cancel = context.WithCancel(context.Background())

	// Initialize database connection (with timeout)
	pool, err := s.initDatabase()
	if err != nil {
		return err
	}
	s.pool = pool

	// Initialize rate limit store (Redis or in-memory)
	rateLimitStore, cleanup, err := s.initRateLimitStore()
	if err != nil {
		return err
	}
	s.rateLimitCleanup = cleanup

	// Initialize services (DI container)
	services := s.initServices(s.pool)

	// Setup HTTP server (router + timeouts)
	if err := s.setupHTTPServer(services, rateLimitStore); err != nil {
		// Use rateLimitOnce so cleanup is idempotent if caller also calls Stop() after failed Start()
		s.rateLimitOnce.Do(func() {
			if s.rateLimitCleanup != nil {
				s.rateLimitCleanup()
			}
		})
		return err
	}

	// Start server in goroutine
	go func() {
		s.logger.Info().
			Str("port", s.config.Port).
			Msg("Starting HTTP server")
		if err := s.server.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			s.logger.Error().Err(err).Msg("HTTP server error")
			// If the server failed hard, trigger shutdown
			s.cancel()
		}
	}()

	// Block until we get a shutdown signal, then gracefully stop
	s.waitForShutdown()
	return nil
}

// initDatabase initializes the database connection (with timeout)
func (s *Server) initDatabase() (*pgxpool.Pool, error) {
	dsn := s.config.GetDatabaseDSN()
	if dsn == "" {
		s.logger.Warn().Msg("Database DSN not set; running without PostgreSQL persistence")
		return nil, nil
	}

	// Build pool with a bounded init timeout
	ctx, cancel := context.WithTimeout(s.ctx, 5*time.Second)
	defer cancel()

	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		return nil, err
	}

	// Verify connectivity
	if err := pool.Ping(ctx); err != nil {
		pool.Close()
		return nil, err
	}

	migrationsDir := integration.DefaultMigrationsDir()
	migrateCtx, migrateCancel := context.WithTimeout(s.ctx, s.config.MigrationTimeout)
	defer migrateCancel()
	if _, err := dbmigrate.RunMigrationsFromDirContext(migrateCtx, dsn, migrationsDir); err != nil {
		pool.Close()
		return nil, err
	}

	s.logger.Info().Msg("Connected to PostgreSQL")
	return pool, nil
}

// initRateLimitStore returns a limiter store (Redis or in-memory) and a cleanup function.
// If RedisURL is empty, uses in-memory store and no-op cleanup.
// Supports IAM auth + TLS via REDIS_IAM_AUTH, REDIS_CA_CERT / REDIS_CA_CERT_PATH (e.g. GCP Memorystore).
func (s *Server) initRateLimitStore() (limiter.Store, func(), error) {
	redisURL := strings.TrimSpace(s.config.RedisURL)
	if redisURL == "" {
		if s.config.IsProduction() {
			s.logger.Warn().Msg("REDIS_URL not set in production; rate limits are per instance (in-memory)")
		}
		return memory.NewStore(), func() {}, nil
	}

	opts, cleanup, err := redisclient.Options(s.ctx, s.config, s.logger)
	if err != nil {
		return nil, nil, err
	}
	client := redis.NewClient(opts)
	ctx, cancel := context.WithTimeout(s.ctx, 5*time.Second)
	defer cancel()
	if err := client.Ping(ctx).Err(); err != nil {
		client.Close()
		cleanup()
		return nil, nil, err
	}
	if s.config.RedisIAMAuth {
		s.logger.Info().Msg("Connected to Redis for rate limiting (IAM auth + TLS)")
	} else {
		s.logger.Info().Msg("Connected to Redis for rate limiting")
	}

	limiterStore, err := redisstore.NewStoreWithOptions(client, limiter.StoreOptions{Prefix: "limiter"})
	if err != nil {
		client.Close()
		cleanup()
		return nil, nil, err
	}
	return limiterStore, func() { client.Close(); cleanup() }, nil
}

// Services holds all application services
type Services struct {
	Registry  *registry.Service
	Workspace *workspace.Service
	Runner    *runner.Service
	Pool      *pgxpool.Pool
}

// initServices initializes all application services
func (s *Server) initServices(pool *pgxpool.Pool) *Services {
	// Initialize store (in-memory for now)
	memStore := store.NewInMemoryStore()

	// Initialize registry service + repo (if DB present)
	regSvc := registry.NewService()
	if pool != nil {
		regSvc = regSvc.WithRepository(registry.NewRepository(pool))
	}

	// Initialize workspace service; collections go through Postgres when a
	// pool is present, otherwise the memory adapter wrapping memStore.
	var collectionsRepo workspace.CollectionsRepository
	if pool != nil {
		collectionsRepo = workspace.NewPostgresCollectionsRepository(pool, s.logger)
	}
	wk := workspace.NewService(memStore, collectionsRepo)

	// Initialize runner service
	run := runner.NewService(regSvc)

	return &Services{
		Registry:  regSvc,
		Workspace: wk,
		Runner:    run,
		Pool:      pool,
	}
}

// setupHTTPServer configures and sets up the HTTP server
func (s *Server) setupHTTPServer(services *Services, rateLimitStore limiter.Store) error {
	// Set Gin mode
	gin.SetMode(s.config.Mode)

	// Create router (keep middlewares inside httpapi wiring)
	router := gin.New()
	router.Use(gin.Recovery())

	// Setup routes (rate limit middleware attached inside httpapi when store is non-nil)
	if err := httpapi.RegisterRoutes(router, services.Registry, services.Workspace, services.Runner, s.logger, s.config, rateLimitStore, services.Pool); err != nil {
		return err
	}

	// Create HTTP server with defensive timeouts
	s.server = &http.Server{
		Addr:              ":" + s.config.Port,
		Handler:           router,
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       10 * time.Second,
		WriteTimeout:      15 * time.Second,
		IdleTimeout:       60 * time.Second,
	}
	return nil
}

// waitForShutdown waits for interrupt signal and gracefully shuts down the server
func (s *Server) waitForShutdown() {
	quit := make(chan os.Signal, 1)
	signal.Notify(quit, syscall.SIGINT, syscall.SIGTERM)

	select {
	case sig := <-quit:
		s.logger.Info().Str("signal", sig.String()).Msg("Shutdown requested")
	case <-s.ctx.Done():
		s.logger.Info().Msg("Context canceled; shutting down")
	}

	// Create context with timeout for shutdown
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	// Attempt graceful HTTP shutdown
	if s.server != nil {
		if err := s.server.Shutdown(ctx); err != nil {
			s.logger.Error().Err(err).Msg("HTTP server forced to shutdown")
		} else {
			s.logger.Info().Msg("HTTP server shut down gracefully")
		}
	}

	// Close DB pool if present
	if s.pool != nil {
		s.pool.Close()
		s.logger.Info().Msg("Closed PostgreSQL pool")
	}

	// Close rate limit Redis client if used (idempotent via sync.Once)
	s.rateLimitOnce.Do(func() {
		if s.rateLimitCleanup != nil {
			s.rateLimitCleanup()
			s.logger.Info().Msg("Closed rate limit store connection")
		}
	})

	// Cancel root context last
	if s.cancel != nil {
		s.cancel()
	}
}

// Stop gracefully stops the server (programmatic)
func (s *Server) Stop(ctx context.Context) error {
	if s.server == nil {
		return nil
	}
	// Close HTTP server
	if err := s.server.Shutdown(ctx); err != nil {
		return err
	}
	// Close DB pool
	if s.pool != nil {
		s.pool.Close()
	}
	// Close rate limit Redis client / IAM refresher if used (idempotent via sync.Once)
	s.rateLimitOnce.Do(func() {
		if s.rateLimitCleanup != nil {
			s.rateLimitCleanup()
			s.logger.Info().Msg("Closed rate limit store connection")
		}
	})
	// Cancel root context
	if s.cancel != nil {
		s.cancel()
	}
	return nil
}
