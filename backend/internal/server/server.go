package server

import (
	"context"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/datahopper/backend/internal/config"
	"github.com/datahopper/backend/internal/httpapi"
	"github.com/datahopper/backend/internal/registry"
	"github.com/datahopper/backend/internal/runner"
	"github.com/datahopper/backend/internal/store"
	"github.com/datahopper/backend/internal/workspace"
	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/rs/zerolog"
)

// Server represents the HTTP server
type Server struct {
	config *config.Config
	logger zerolog.Logger

	server *http.Server
	pool   *pgxpool.Pool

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

	// Initialize services (DI container)
	services := s.initServices(s.pool)

	// Setup HTTP server (router + timeouts)
	s.setupHTTPServer(services)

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

	s.logger.Info().Msg("Connected to PostgreSQL")
	return pool, nil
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
		// Attempt to load any available registry on startup; ignore error if none
		_ = regSvc.LoadAnyAvailableRegistry(s.ctx)
	}

	// Initialize workspace service
	wk := workspace.NewService(memStore)

	// Initialize runner service
	run := runner.NewService(regSvc)

	// TEMP: stashing pool for save-request handler shim (remove when DI is done)
	if pool != nil {
		httpapi.ApiRunnerPoolSet(pool)
	}

	return &Services{
		Registry:  regSvc,
		Workspace: wk,
		Runner:    run,
		Pool:      pool,
	}
}

// setupHTTPServer configures and sets up the HTTP server
func (s *Server) setupHTTPServer(services *Services) {
	// Set Gin mode
	gin.SetMode(s.config.Mode)

	// Create router (keep middlewares inside httpapi wiring)
	router := gin.New()
	router.Use(gin.Recovery())

	// Setup routes
	httpapi.RegisterRoutes(router, services.Registry, services.Workspace, services.Runner, s.logger)

	// Create HTTP server with defensive timeouts
	s.server = &http.Server{
		Addr:              ":" + s.config.Port,
		Handler:           router,
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       10 * time.Second,
		WriteTimeout:      15 * time.Second,
		IdleTimeout:       60 * time.Second,
	}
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
	// Cancel root context
	if s.cancel != nil {
		s.cancel()
	}
	return nil
}
