package httpapi

import (
	"github.com/datahopper/backend/internal/registry"
	"github.com/datahopper/backend/internal/runner"
	"github.com/datahopper/backend/internal/workspace"
	"github.com/gin-gonic/gin"
	"github.com/rs/zerolog"
)

// API provides HTTP API endpoints for DataHopper
type API struct {
	registry  *registry.Service
	workspace *workspace.Service
	runner    *runner.Service
	logger    zerolog.Logger
}

// RegisterRoutes sets up all the API routes
func RegisterRoutes(r *gin.Engine, registry *registry.Service, workspace *workspace.Service, runner *runner.Service, logger zerolog.Logger) {
	// Create API instance
	api := &API{
		registry:  registry,
		workspace: workspace,
		runner:    runner,
		logger:    logger,
	}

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

	// Sessions + Auth routes (Auth0 Universal Login)
	api.setupAuth(r)

	// Test endpoint for multipart debugging
	r.POST("/api/test/multipart", api.testMultipart)

	// API routes
	apiGroup := r.Group("/api")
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

		// Environments
		apiGroup.GET("/environments", api.listEnvironments)
		apiGroup.POST("/environments", api.createEnvironment)
		apiGroup.PUT("/environments/:name", api.updateEnvironment)
		apiGroup.DELETE("/environments/:name", api.deleteEnvironment)

		// Request execution
		apiGroup.POST("/run", api.runRequest)

		// Transactional save-request endpoint under /api as well (compat)
		apiGroup.POST("/save-request", api.saveRequest)

		// Preferences
		apiGroup.GET("/preferences", api.getPreferences)
		apiGroup.PUT("/preferences", api.updatePreferences)

		// Private GitHub releases proxy
		apiGroup.GET("/releases/latest", api.getLatestRelease)
		apiGroup.GET("/releases/download", api.downloadReleaseAsset)

        // Desktop app auto-update endpoints
        // Register download routes with explicit channel values (wildcards can't follow params in Gin)
        api.logger.Info().Msg("Registering /desktop-updates/alpha/download/*filepath [GET, HEAD]")
        apiGroup.GET("/desktop-updates/alpha/download/*filepath", api.downloadDesktopAsset)
        apiGroup.HEAD("/desktop-updates/alpha/download/*filepath", api.downloadDesktopAsset)
        api.logger.Info().Msg("Registering /desktop-updates/beta/download/*filepath [GET, HEAD]")
        apiGroup.GET("/desktop-updates/beta/download/*filepath", api.downloadDesktopAsset)
        apiGroup.HEAD("/desktop-updates/beta/download/*filepath", api.downloadDesktopAsset)
        api.logger.Info().Msg("Registering /desktop-updates/latest/download/*filepath [GET, HEAD]")
        apiGroup.GET("/desktop-updates/latest/download/*filepath", api.downloadDesktopAsset)
        apiGroup.HEAD("/desktop-updates/latest/download/*filepath", api.downloadDesktopAsset)
        api.logger.Info().Msg("Registering /desktop-updates/download/*filepath [GET, HEAD]")
        apiGroup.GET("/desktop-updates/download/*filepath", api.downloadDesktopAsset)
        apiGroup.HEAD("/desktop-updates/download/*filepath", api.downloadDesktopAsset)
		// Then manifest routes
		apiGroup.GET("/desktop-updates/:channel/latest.yml", api.getDesktopUpdateManifest)
		apiGroup.GET("/desktop-updates/:channel/latest-mac.yml", api.getDesktopUpdateManifest)
		apiGroup.GET("/desktop-updates/:channel/latest-linux.yml", api.getDesktopUpdateManifest)

		api.logger.Info().Msg("Desktop update routes registered")
	}

	api.logger.Info().Msg("All API routes registered")
}
