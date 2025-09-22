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
	// Initialize database connection
	pool, err := s.initDatabase()
	if err != nil {
		return err
	}

	// Initialize services
	services := s.initServices(pool)

	// Setup HTTP server
	s.setupHTTPServer(services)

	// Start server in goroutine
	go func() {
		s.logger.Info().Str("port", s.config.Port).Msg("Starting HTTP server...")
		if err := s.server.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			s.logger.Fatal().Err(err).Msg("Failed to start server")
		}
	}()

	// Wait for interrupt signal to gracefully shutdown
	s.waitForShutdown()

	return nil
}

// initDatabase initializes the database connection
func (s *Server) initDatabase() (*pgxpool.Pool, error) {
	dsn := s.config.GetDatabaseDSN()
	if dsn == "" {
		s.logger.Warn().Msg("Database DSN not set; running without PostgreSQL persistence")
		return nil, nil
	}

	ctx := context.Background()
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		return nil, err
	}

	if err := pool.Ping(ctx); err != nil {
		return nil, err
	}

	s.logger.Info().Msg("Connected to PostgreSQL")
	return pool, nil
}

// initServices initializes all application services
func (s *Server) initServices(pool *pgxpool.Pool) *Services {
	// Initialize store
	store := store.NewInMemoryStore()

	// Initialize registry service
	regSvc := registry.NewService()
	if pool != nil {
		regSvc = regSvc.WithRepository(registry.NewRepository(pool))
		// Attempt to load any available registry on startup; ignore error if none
		_ = regSvc.LoadAnyAvailableRegistry(context.Background())
	}

	// Initialize workspace service
	workspace := workspace.NewService(store)

	// Initialize runner service
	runner := runner.NewService(regSvc)

	// Initialize HTTP API
	api := httpapi.NewAPI(regSvc, workspace, runner, s.logger)

	// Stash pool for save-request handler shim
	if pool != nil {
		httpapi.ApiRunnerPoolSet(pool)
	}

	return &Services{
		API:       api,
		Registry:  regSvc,
		Workspace: workspace,
		Runner:    runner,
		Pool:      pool,
	}
}

// Services holds all application services
type Services struct {
	API       *httpapi.API
	Registry  *registry.Service
	Workspace *workspace.Service
	Runner    *runner.Service
	Pool      *pgxpool.Pool
}

// setupHTTPServer configures and sets up the HTTP server
func (s *Server) setupHTTPServer(services *Services) {
	// Set Gin mode
	gin.SetMode(s.config.Mode)

	// Create router
	router := gin.New()
	router.Use(gin.Recovery())

	// Setup routes
	services.API.SetupRoutes(router)

	// Create HTTP server
	s.server = &http.Server{
		Addr:    ":" + s.config.Port,
		Handler: router,
	}
}

// waitForShutdown waits for interrupt signal and gracefully shuts down the server
func (s *Server) waitForShutdown() {
	quit := make(chan os.Signal, 1)
	signal.Notify(quit, syscall.SIGINT, syscall.SIGTERM)
	<-quit

	s.logger.Info().Msg("Shutting down server...")

	// Create context with timeout for shutdown
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	// Attempt graceful shutdown
	if err := s.server.Shutdown(ctx); err != nil {
		s.logger.Fatal().Err(err).Msg("Server forced to shutdown")
	}

	s.logger.Info().Msg("Server exited gracefully")
}

// Stop gracefully stops the server
func (s *Server) Stop(ctx context.Context) error {
	if s.server == nil {
		return nil
	}
	return s.server.Shutdown(ctx)
}
