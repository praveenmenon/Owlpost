package httpapi

import "github.com/gin-gonic/gin"

// RegisterRoutes sets up all the API routes
func RegisterRoutes(r *gin.Engine, api *API) {
	api.logger.Info().Msg("Setting up API routes")

	// Sessions MUST be installed first so /login and /callback share the same store/cookie
	InstallSessions(r)

	// Make compact session profile available everywhere (so /me and others can read it)
	r.Use(api.sessionProfileMiddleware())

	r.Use(api.corsMiddleware())
	r.Use(api.loggingMiddleware())
	r.Use(api.errorHandler())

	// Sessions + Auth routes (Auth0 Universal Login)
	api.setupAuth(r)

	// Test endpoint for multipart debugging
	r.POST("/api/test/multipart", api.testMultipart)

	// Expose save-request at root per spec
	r.POST("/v1/save-request", api.saveRequest)

	// API routes
	apiGroup := r.Group("/api")
	{
		// Protobuf registration
		apiGroup.POST("/protos/register", api.registerProtos)
		apiGroup.POST("/protos/register/upload", api.registerProtosFromUpload)
		apiGroup.POST("/protos/validate", api.validateProtos)
		apiGroup.GET("/registry/messages", api.listMessages)
		apiGroup.GET("/registry/messages/:fqn/schema", api.getMessageSchema)
		apiGroup.GET("/registry/messages/:fqn/fields", api.getMessageFields)
		api.logger.Info().Msg("Registered schema endpoint")

		// Collection-specific protobuf management
		apiGroup.POST("/protos/register/collection", api.registerCollectionProtobuf)
		apiGroup.GET("/collections/:id/protobufs", api.listCollectionProtobufs)
		apiGroup.GET("/collections/:id/protobufs/check", api.checkCollectionProtobufs)
		// Collection-scoped message types (with precedence over globals)
		apiGroup.GET("/collections/:id/messages", api.listCollectionMessages)
		apiGroup.DELETE("/collections/:id/protobufs/:protoId", api.deleteCollectionProtobuf)

		// Global protobufs listing
		apiGroup.GET("/protobufs", api.listGlobalProtobufs)
		// Global protobuf delete (soft-delete). Optional query ?version=v...
		apiGroup.DELETE("/protobufs/:name", api.deleteGlobalProtobuf)

		// Collections
		apiGroup.GET("/collections", api.listCollections)
		apiGroup.POST("/collections", api.createCollection)
		apiGroup.GET("/collections/:id", api.getCollection)
		apiGroup.PUT("/collections/:id", api.updateCollection)
		apiGroup.DELETE("/collections/:id", api.deleteCollection)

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
		apiGroup.POST("/v1/save-request", api.saveRequest)

		// Preferences
		apiGroup.GET("/preferences", api.getPreferences)
		apiGroup.PUT("/preferences", api.updatePreferences)
	}
}
