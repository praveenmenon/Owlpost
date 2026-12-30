package sidecarhttp

import (
	"fmt"
	"net/http"
	"path/filepath"
	"strings"
	"sync"

	"github.com/gin-gonic/gin"
	"github.com/praveenmenon/Owlpost/backend/internal/demo"
	"github.com/praveenmenon/Owlpost/backend/internal/localapi"
	"github.com/praveenmenon/Owlpost/backend/internal/registry"
	"github.com/praveenmenon/Owlpost/backend/internal/runner"
	"github.com/praveenmenon/Owlpost/backend/internal/types"
	"github.com/rs/zerolog"
)

// State holds the in-memory registry and runner for the local sidecar.
type State struct {
	mu     sync.RWMutex
	reg    *registry.Service
	runner *runner.Service
	logger zerolog.Logger
}

// NewState creates sidecar HTTP state with an empty registry.
func NewState(logger zerolog.Logger) *State {
	return &State{logger: logger}
}

func (s *State) refreshRegistry(fileContents map[string][]byte) (*registry.Service, *runner.Service, error) {
	reg, err := registry.NewEphemeralFromVirtualFS(fileContents, s.logger)
	if err != nil {
		return nil, nil, err
	}
	run := runner.NewService(reg)
	s.mu.Lock()
	defer s.mu.Unlock()
	s.reg = reg
	s.runner = run
	return reg, run, nil
}

func (s *State) registry() (*registry.Service, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	if s.reg == nil {
		return nil, fmt.Errorf("no protos loaded")
	}
	return s.reg, nil
}

func (s *State) runnerSvc() (*runner.Service, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	if s.runner == nil {
		return nil, fmt.Errorf("no protos loaded")
	}
	return s.runner, nil
}

// NewRouter returns the /v1 sidecar HTTP routes.
func (s *State) NewRouter() *gin.Engine {
	gin.SetMode(gin.ReleaseMode)
	r := gin.New()
	r.Use(gin.Recovery())

	v1 := r.Group("/v1")
	v1.GET("/health", func(c *gin.Context) {
		c.JSON(http.StatusOK, gin.H{"ok": true, "kind": "owlpost-sidecar"})
	})

	type protoFilesReq struct {
		Files map[string]string `json:"files" binding:"required"`
	}

	parseProtoFilesBody := func(files map[string]string) (map[string][]byte, error) {
		contents := make(map[string][]byte, len(files))
		for name, content := range files {
			key := filepath.ToSlash(strings.TrimSpace(name))
			if key == "" {
				continue
			}
			contents[key] = []byte(content)
		}
		if len(contents) == 0 {
			return nil, fmt.Errorf("no proto files provided")
		}
		return contents, nil
	}

	v1.POST("/protos/validate", func(c *gin.Context) {
		var req protoFilesReq
		if err := c.ShouldBindJSON(&req); err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
			return
		}
		contents, err := parseProtoFilesBody(req.Files)
		if err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
			return
		}
		reg, err := registry.NewEphemeralFromVirtualFS(contents, s.logger)
		if err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
			return
		}
		rpcMethodCount := 0
		if methods, listErr := reg.ListRPCMethods(); listErr == nil {
			rpcMethodCount = len(methods)
		}
		c.JSON(http.StatusOK, gin.H{"ok": true, "fileCount": len(contents), "rpcMethodCount": rpcMethodCount})
	})

	v1.POST("/protos/load", func(c *gin.Context) {
		var req protoFilesReq
		if err := c.ShouldBindJSON(&req); err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
			return
		}
		contents, err := parseProtoFilesBody(req.Files)
		if err != nil {
			if err.Error() == "no proto files provided" {
				s.mu.Lock()
				s.reg = nil
				s.runner = nil
				s.mu.Unlock()
				c.JSON(http.StatusOK, gin.H{"ok": true, "fileCount": 0})
				return
			}
			c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
			return
		}
		if _, _, err := s.refreshRegistry(contents); err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
			return
		}
		c.JSON(http.StatusOK, gin.H{"ok": true, "fileCount": len(contents)})
	})

	v1.GET("/rpc-methods", func(c *gin.Context) {
		reg, err := s.registry()
		if err != nil {
			c.JSON(http.StatusOK, []any{})
			return
		}
		methods, err := reg.ListRPCMethods()
		if err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
			return
		}
		c.JSON(http.StatusOK, methods)
	})

	v1.GET("/registry/messages", func(c *gin.Context) {
		reg, err := s.registry()
		if err != nil {
			c.JSON(http.StatusOK, []any{})
			return
		}
		types, err := reg.ListMessageTypes()
		if err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
			return
		}
		out := make([]gin.H, len(types))
		for i, fqn := range types {
			out[i] = gin.H{"fqName": fqn}
		}
		c.JSON(http.StatusOK, out)
	})

	v1.GET("/registry/messages/:fqn/fields", func(c *gin.Context) {
		fqn := c.Param("fqn")
		reg, err := s.registry()
		if err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
			return
		}
		fields, err := localapi.FlattenMessageFields(reg, fqn)
		if err != nil {
			c.JSON(http.StatusNotFound, gin.H{
				"error": fmt.Sprintf("message type %q is not in the compiled protobuf registry", fqn),
			})
			return
		}
		c.JSON(http.StatusOK, fields)
	})

	v1.GET("/registry/messages/:fqn/schema", func(c *gin.Context) {
		fqn := c.Param("fqn")
		reg, err := s.registry()
		if err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
			return
		}
		schema, err := reg.GetSchemaService().GetMessageSchema(fqn)
		if err != nil {
			c.JSON(http.StatusNotFound, gin.H{
				"error": fmt.Sprintf("message type %q is not in the compiled protobuf registry", fqn),
			})
			return
		}
		c.JSON(http.StatusOK, schema)
	})

	v1.POST("/encode", func(c *gin.Context) {
		var req localapi.EncodeRequest
		if err := c.ShouldBindJSON(&req); err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
			return
		}
		svc, err := s.runnerSvc()
		if err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
			return
		}
		res, err := localapi.EncodeBody(svc, req)
		if err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
			return
		}
		if res.IsError {
			c.JSON(http.StatusBadRequest, res)
			return
		}
		c.JSON(http.StatusOK, res)
	})

	v1.POST("/decode", func(c *gin.Context) {
		var req localapi.DecodeRequest
		if err := c.ShouldBindJSON(&req); err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
			return
		}
		svc, err := s.runnerSvc()
		if err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
			return
		}
		res, err := localapi.DecodeBody(svc, req)
		if err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
			return
		}
		c.JSON(http.StatusOK, res)
	})

	v1.POST("/fixtures/convert", s.handleFixtureConvert)

	v1.POST("/demo/run", func(c *gin.Context) {
		var req runner.RunReq
		if err := c.ShouldBindJSON(&req); err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
			return
		}
		if !demo.IsDemoURL(req.URL) {
			c.JSON(http.StatusBadRequest, gin.H{"error": "url is not a demo endpoint"})
			return
		}
		svc, err := s.runnerSvc()
		if err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
			return
		}
		mock, err := demo.GenerateMockResponse(svc, &req)
		if err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
			return
		}
		c.JSON(http.StatusOK, mock)
	})

	type demoClientStreamReq struct {
		FullMethod string              `json:"fullMethod" binding:"required"`
		Messages   [][]types.BodyField `json:"messages" binding:"required"`
	}
	v1.POST("/demo/grpc/server-stream", func(c *gin.Context) {
		var req runner.RunReq
		if err := c.ShouldBindJSON(&req); err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
			return
		}
		if !demo.IsDemoURL(req.URL) {
			c.JSON(http.StatusBadRequest, gin.H{"error": "url is not a demo endpoint"})
			return
		}
		svc, err := s.runnerSvc()
		if err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
			return
		}
		chunks, err := demo.GenerateMockServerStream(svc, &req)
		if err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
			return
		}
		c.JSON(http.StatusOK, gin.H{"chunks": chunks})
	})
	v1.POST("/demo/grpc/client-stream", func(c *gin.Context) {
		var req demoClientStreamReq
		if err := c.ShouldBindJSON(&req); err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
			return
		}
		svc, err := s.runnerSvc()
		if err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
			return
		}
		mock, err := demo.GenerateMockClientStreamResponse(svc, req.FullMethod, req.Messages)
		if err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
			return
		}
		c.JSON(http.StatusOK, mock)
	})
	type demoBidiChunkReq struct {
		FullMethod string            `json:"fullMethod" binding:"required"`
		Body       []types.BodyField `json:"body"`
		Sequence   int               `json:"sequence"`
	}
	v1.POST("/demo/grpc/bidi-chunk", func(c *gin.Context) {
		var req demoBidiChunkReq
		if err := c.ShouldBindJSON(&req); err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
			return
		}
		svc, err := s.runnerSvc()
		if err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
			return
		}
		chunk, err := demo.GenerateMockBidiStreamChunk(svc, req.FullMethod, req.Body, req.Sequence)
		if err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
			return
		}
		c.JSON(http.StatusOK, gin.H{"chunkBase64": chunk})
	})

	s.RegisterMCPDebugRoutes(v1)

	return r
}
