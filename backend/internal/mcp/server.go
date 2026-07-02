package mcp

import (
	"context"
	"encoding/json"
	"fmt"

	sdkmcp "github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/praveenmenon/Owlpost/backend/internal/localworkspace"
	"github.com/praveenmenon/Owlpost/backend/internal/sidecarhttp"
)

const agentPresentationHint = " Present collection and request names only to the user; do not expose internal ids or filesystem paths."

// RunStdio starts the MCP server on stdin/stdout.
func RunStdio(ctx context.Context, state *sidecarhttp.State) error {
	return NewServer(state).Run(ctx, &sdkmcp.StdioTransport{})
}

// NewServer builds an MCP server with OwlPost workspace tools registered.
func NewServer(state *sidecarhttp.State) *sdkmcp.Server {
	svc := NewService(state)
	server := sdkmcp.NewServer(&sdkmcp.Implementation{Name: "owlpost", Version: "0.1.0"}, nil)
	registerTools(server, svc)
	return server
}

func registerTools(server *sdkmcp.Server, svc *Service) {
	sdkmcp.AddTool(server, &sdkmcp.Tool{
		Name:        "owlpost_list_collections",
		Description: "List local OwlPost collections by name, with request counts and proto readiness." + agentPresentationHint,
	}, func(ctx context.Context, req *sdkmcp.CallToolRequest, _ struct{}) (*sdkmcp.CallToolResult, any, error) {
		cols, err := localworkspace.ReadCollections(svc.home)
		if err != nil {
			return toolError(err)
		}
		return toolJSON(map[string]any{
			"collections": localworkspace.SummarizeCollectionsForAgent(cols),
		})
	})

	sdkmcp.AddTool(server, &sdkmcp.Tool{
		Name:        "owlpost_list_requests",
		Description: "List saved requests in a collection by collectionName. Includes transport, method type, proto types, and requiredVariables for unresolved {{VAR}} placeholders." + agentPresentationHint,
	}, func(ctx context.Context, req *sdkmcp.CallToolRequest, in listRequestsIn) (*sdkmcp.CallToolResult, any, error) {
		col, err := svc.getCollectionByName(in.CollectionName)
		if err != nil {
			return toolError(err)
		}
		reg, _, regErr := svc.loadCollectionRegistry(col.ID)
		summaries := make([]localworkspace.AgentRequestView, 0, len(col.Requests))
		for i := range col.Requests {
			summaries = append(summaries, localworkspace.SummarizeRequestForAgent(col, &col.Requests[i], svc.envConfig(), reg, regErr))
		}
		return toolJSON(map[string]any{
			"collectionName": col.Name,
			"requests":       summaries,
		})
	})

	runResultHint := " Run result: prefer ok, grpcStatus/grpcStatusName for gRPC. On failure, read errorMessage; decoded is empty. status 503 on gRPC means UNAVAILABLE (server/tunnel down), not HTTP."

	sdkmcp.AddTool(server, &sdkmcp.Tool{
		Name:        "owlpost_run_saved_request",
		Description: "Run one saved request by collectionName and requestName. Supply variable values for any requiredVariables from list_requests." + runResultHint + agentPresentationHint,
	}, func(ctx context.Context, req *sdkmcp.CallToolRequest, in runSavedRequestIn) (*sdkmcp.CallToolResult, any, error) {
		col, err := svc.getCollectionByName(in.CollectionName)
		if err != nil {
			return toolError(err)
		}
		saved, err := localworkspace.FindRequest(col, "", in.RequestName)
		if err != nil {
			return toolError(err)
		}
		reg, run, err := svc.loadRegistryForCollection(col)
		if err != nil {
			return toolError(err)
		}
		savedRun, err := localworkspace.ExecuteSavedRequest(col, saved, in.Variables, svc.envConfig(), reg, run)
		if err != nil {
			return toolError(err)
		}
		return toolJSON(localworkspace.BuildAgentRunResult(localworkspace.AgentRunInput{
			SavedReq: savedRun.SavedReq,
			RunReq:   savedRun.RunReq,
			Result:   savedRun.Result,
			IsDemo:   savedRun.IsDemo,
			VarNames: savedRun.VarNames,
		}))
	})

	sdkmcp.AddTool(server, &sdkmcp.Tool{
		Name:        "owlpost_run_collection",
		Description: "Smoke-run all saved requests in a collection by collectionName sequentially; continues on failure and returns a summary." + runResultHint + agentPresentationHint,
	}, func(ctx context.Context, req *sdkmcp.CallToolRequest, in runCollectionIn) (*sdkmcp.CallToolResult, any, error) {
		col, err := svc.getCollectionByName(in.CollectionName)
		if err != nil {
			return toolError(err)
		}
		reg, run, err := svc.loadRegistryForCollection(col)
		if err != nil {
			return toolError(err)
		}
		results := localworkspace.ExecuteCollection(col, in.Variables, svc.envConfig(), reg, run)
		return toolJSON(map[string]any{
			"collectionName": col.Name,
			"results":        localworkspace.AgentCollectionRunFromResults(results),
		})
	})
}

type listRequestsIn struct {
	CollectionName string `json:"collectionName" jsonschema:"Collection display name"`
}

type runSavedRequestIn struct {
	CollectionName string            `json:"collectionName" jsonschema:"Collection display name"`
	RequestName    string            `json:"requestName" jsonschema:"Saved request display name"`
	Variables      map[string]string `json:"variables,omitempty" jsonschema:"Values for unresolved {{VAR}} placeholders"`
}

type runCollectionIn struct {
	CollectionName string            `json:"collectionName" jsonschema:"Collection display name"`
	Variables      map[string]string `json:"variables,omitempty" jsonschema:"Shared variable values for requests in the collection"`
}

func toolJSON(v any) (*sdkmcp.CallToolResult, any, error) {
	return &sdkmcp.CallToolResult{
		Content: []sdkmcp.Content{
			&sdkmcp.TextContent{Text: mustJSON(v)},
		},
	}, v, nil
}

func toolError(err error) (*sdkmcp.CallToolResult, any, error) {
	return &sdkmcp.CallToolResult{
		Content: []sdkmcp.Content{
			&sdkmcp.TextContent{Text: err.Error()},
		},
		IsError: true,
	}, nil, nil
}

func mustJSON(v any) string {
	b, err := json.MarshalIndent(v, "", "  ")
	if err != nil {
		return fmt.Sprintf("%v", v)
	}
	return string(b)
}
