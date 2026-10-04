package httpapi

import (
	"context"
	"fmt"
	"sync"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/praveenmenon/Owlpost/backend/internal/config"
	"github.com/praveenmenon/Owlpost/backend/internal/identity"
	"github.com/praveenmenon/Owlpost/backend/internal/ownership"
	"github.com/praveenmenon/Owlpost/backend/internal/registry"
	"github.com/praveenmenon/Owlpost/backend/internal/runner"
	"github.com/praveenmenon/Owlpost/backend/internal/sampleseed"
	"github.com/praveenmenon/Owlpost/backend/internal/workspace"
	"github.com/rs/zerolog"
	"github.com/ulule/limiter/v3"
)

// API provides HTTP API endpoints for Owlpost
type API struct {
	registry   *registry.Service
	workspace  *workspace.Service
	runner     *runner.Service
	identity   *identity.Service
	ownership  *ownership.Service
	sampleSeed *sampleseed.Service
	logger     zerolog.Logger
	config     *config.Config
	pool       *pgxpool.Pool

	requestsJSONColsOnce sync.Once
	requestsHasJSONCols  bool

	envSchemaOnce sync.Once
	envSchemaCaps environmentSchemaCaps
}

// RegisterRoutes sets up all the API routes.
// rateLimitStore may be nil to completely disable rate limiting (e.g. in tests).
// When REDIS_URL is empty, the server passes an in-memory limiter.Store, so rate
// limiting remains enabled on a per-instance basis even without Redis.
// pool may be nil when running without PostgreSQL persistence.
func RegisterRoutes(r *gin.Engine, registry *registry.Service, workspace *workspace.Service, runner *runner.Service, logger zerolog.Logger, cfg *config.Config, rateLimitStore limiter.Store, pool *pgxpool.Pool) error {
	// In production we are behind a trusted proxy (e.g. Cloud Run); trust X-Forwarded-* for ClientIP.
	// Use explicit trust-all list; SetTrustedProxies(nil) disables trust. Log but do not fail on error
	// so startup is not blocked (avoids Cloud Run "container failed to start" on proxy config edge cases).
	if cfg.IsProduction() {
		if err := r.SetTrustedProxies([]string{"0.0.0.0/0", "::/0"}); err != nil {
			logger.Warn().Err(err).Msg("failed to set trusted proxies; ClientIP may be incorrect")
		}
	}

	var identitySvc *identity.Service
	var ownershipSvc *ownership.Service
	var sampleSeedSvc *sampleseed.Service
	if pool != nil {
		identitySvc = identity.NewService(identity.NewPostgresRepository(pool, logger), logger)
		ownershipSvc = ownership.NewService(ownership.NewPostgresRepository(pool, logger), logger)
	}

	// Create API instance
	api := &API{
		registry:  registry,
		workspace: workspace,
		runner:    runner,
		identity:  identitySvc,
		ownership: ownershipSvc,
		logger:    logger,
		config:    cfg,
		pool:      pool,
	}

	if pool != nil {
		sampleSeedSvc = sampleseed.NewService(
			sampleseed.NewPostgresWriter(pool),
			sampleseed.WithRPCStatsRecompute(func(ctx context.Context, ownerID uuid.UUID, collectionID string) {
				api.recomputeCollectionRPCStatsBestEffort(ctx, ownerID, collectionID)
			}),
		)
	}
	api.sampleSeed = sampleSeedSvc

	// Set loggers for services
	registry.SetLogger(logger)
	runner.SetLogger(logger)
	api.logger.Info().Msg("Setting up API routes")

	// Sessions MUST be installed first so /login and /callback share the same store/cookie
	InstallSessions(r)

	// Make compact session profile available everywhere (so /me and others can read it)
	r.Use(sessionProfileMiddleware(api))

	r.Use(corsMiddleware(api))
	r.Use(loggingMiddleware(api))
	r.Use(errorHandler(api))

	// Global rate limit (all requests); expensive endpoints get stricter limit
	var apiGroup *gin.RouterGroup
	if rateLimitStore != nil {
		rl, err := NewRateLimitMiddlewares(rateLimitStore, cfg, logger)
		if err != nil {
			return fmt.Errorf("build rate limit middlewares: %w", err)
		}
		r.Use(rl.Global)
		// Auth routes use only global rate limit (no stricter auth limit)
		api.setupAuth(r)
		// Health (liveness/readiness) — no auth, excluded from rate limit via support paths
		r.GET("/health", api.healthLiveness)
		r.GET("/ready", api.healthReadiness)
		// API routes (expensive endpoints get stricter limit via Expensive middleware)
		apiGroup = r.Group("/api")
		apiGroup.Use(rl.Expensive)
	} else {
		api.setupAuth(r)
		r.GET("/health", api.healthLiveness)
		r.GET("/ready", api.healthReadiness)
		apiGroup = r.Group("/api")
	}
	apiGroup.Use(api.requireAPISession())
	{
		// Protobuf registration
		apiGroup.POST("/protobufs/register", api.registerProtos)
		apiGroup.POST("/protobufs/register/upload", api.registerProtosFromUpload)
		apiGroup.POST("/protobufs/register/collection", api.registerCollectionProtobuf)
		apiGroup.GET("/protobufs", api.listGlobalProtobufs)
		apiGroup.DELETE("/protobufs/:name", api.deleteGlobalProtobuf)
		apiGroup.POST("/protobufs/validate", api.validateProtos)

		// Collection-specific protobuf management
		apiGroup.GET("/collections/:id/protobufs", api.listCollectionProtobufs)
		apiGroup.GET("/collections/:id/protobufs/check", api.checkCollectionProtobufs)

		// Collection-scoped message types (with precedence over globals)
		apiGroup.GET("/collections/:id/messages", api.listCollectionMessages)
		apiGroup.DELETE("/collections/:id/protobufs/:protoId", api.deleteCollectionProtobuf)

		// RPC method discovery from proto files
		apiGroup.GET("/collections/:id/rpc-methods", api.listCollectionRPCMethods)

		// Collections
		apiGroup.GET("/collections", api.listCollections)
		apiGroup.POST("/collections", api.createCollection)
		apiGroup.GET("/collections/:id", api.getCollection)
		apiGroup.PUT("/collections/:id", api.updateCollection)
		apiGroup.DELETE("/collections/:id", api.deleteCollection)

		apiGroup.GET("/registry/messages", api.listMessages)
		apiGroup.GET("/registry/messages/:fqn/schema", api.getMessageSchema)
		apiGroup.GET("/registry/messages/:fqn/fields", api.getMessageFields)
		api.logger.Info().Msg("Registered schema endpoint")

		// Requests
		apiGroup.POST("/collections/:id/requests", api.createRequest)
		apiGroup.GET("/collections/:id/requests/:requestId", api.getRequest)
		apiGroup.PUT("/collections/:id/requests/:requestId", api.updateRequest)
		apiGroup.DELETE("/collections/:id/requests/:requestId", api.deleteRequest)
		// Persist last response (used by desktop local execution path)
		apiGroup.POST("/collections/:id/requests/:requestId/last-response", api.saveLastResponse)

		// Environments
		apiGroup.GET("/environments", api.listEnvironments)
		apiGroup.POST("/environments", api.createEnvironment)
		apiGroup.PUT("/environments/:name", api.updateEnvironment)
		apiGroup.DELETE("/environments/:name", api.deleteEnvironment)

		// Request execution
		apiGroup.POST("/run", api.runRequest)
		apiGroup.POST("/demo/grpc/client-stream", api.runDemoClientStream)
		apiGroup.POST("/demo/grpc/server-stream", api.runDemoServerStream)
		apiGroup.POST("/demo/grpc/bidi-chunk", api.runDemoBidiChunk)

		// Encoding/Decoding helpers for desktop local execution (hybrid)
		apiGroup.POST("/encode", api.encodeBody)
		apiGroup.POST("/decode", api.decodeBody)

		// Transactional save-request endpoint under /api as well (compat)
		apiGroup.POST("/save-request", api.saveRequest)

		// Preferences
		apiGroup.GET("/preferences", api.getPreferences)
		apiGroup.PUT("/preferences", api.updatePreferences)

		// Private GitHub releases proxy
		apiGroup.GET("/releases/latest", api.getLatestRelease)
		apiGroup.GET("/releases/download", api.downloadReleaseAsset)

		// Desktop app auto-update endpoints (GET + HEAD)
		// Supports three channels: dev, test, prod
		apiGroup.GET("/desktop-updates/dev/download/*filepath", api.downloadDesktopAsset)
		apiGroup.HEAD("/desktop-updates/dev/download/*filepath", api.downloadDesktopAsset)
		apiGroup.GET("/desktop-updates/test/download/*filepath", api.downloadDesktopAsset)
		apiGroup.HEAD("/desktop-updates/test/download/*filepath", api.downloadDesktopAsset)
		apiGroup.GET("/desktop-updates/prod/download/*filepath", api.downloadDesktopAsset)
		apiGroup.HEAD("/desktop-updates/prod/download/*filepath", api.downloadDesktopAsset)
		// Then manifest routes
		apiGroup.GET("/desktop-updates/:channel/latest.yml", api.getDesktopUpdateManifest)
		apiGroup.GET("/desktop-updates/:channel/latest-mac.yml", api.getDesktopUpdateManifest)
		apiGroup.GET("/desktop-updates/:channel/latest-linux.yml", api.getDesktopUpdateManifest)
		// Release notes (GitHub release body) for the desktop modal
		apiGroup.GET("/desktop-updates/:channel/release-notes", api.getDesktopReleaseNotes)
		// Paginated list of releases for the channel (previous releases in Settings)
		apiGroup.GET("/desktop-updates/:channel/releases", api.getDesktopReleasesList)

		api.logger.Info().Msg("Desktop update routes registered")

		// Canny SSO token endpoint
		apiGroup.GET("/canny/sso-token", api.cannySSOToken)
	}

	api.logger.Info().Msg("All API routes registered")
	api.StartRPCStatsBackfill()
	return nil
}
