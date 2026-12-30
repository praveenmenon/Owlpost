// owlpost-sidecar is the local loopback API for guest desktop mode (Phase 0).
package main

import (
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"net"
	"net/http"
	"os"

	"github.com/praveenmenon/Owlpost/backend/internal/mcp"
	"github.com/praveenmenon/Owlpost/backend/internal/obs"
	"github.com/praveenmenon/Owlpost/backend/internal/sidecarhttp"
)

func main() {
	maybeRunCLI()

	mcpStdio := flag.Bool("mcp-stdio", false, "run MCP server on stdin/stdout instead of HTTP")
	flag.Parse()

	logger := obs.NewLogger()
	state := sidecarhttp.NewState(logger)

	if *mcpStdio || os.Getenv("OWLPOST_MCP_STDIO") == "1" || os.Getenv("OWLPOST_MCP_STDIO") == "true" {
		if err := mcp.RunStdio(context.Background(), state); err != nil {
			logger.Fatal().Err(err).Msg("mcp stdio server failed")
		}
		return
	}

	bind := os.Getenv("OWLPOST_BIND")
	if bind == "" {
		bind = "127.0.0.1:0"
	}
	ln, err := net.Listen("tcp", bind)
	if err != nil {
		logger.Fatal().Err(err).Msg("listen failed")
	}
	addr := ln.Addr().(*net.TCPAddr)
	port := addr.Port

	if portFile := os.Getenv("OWLPOST_PORT_FILE"); portFile != "" {
		payload, _ := json.Marshal(map[string]any{
			"port": port,
			"pid":  os.Getpid(),
		})
		if err := os.WriteFile(portFile, payload, 0o600); err != nil {
			logger.Fatal().Err(err).Str("file", portFile).Msg("write port file failed")
		}
	}

	r := state.NewRouter()
	logger.Info().Str("addr", fmt.Sprintf("127.0.0.1:%d", port)).Msg("owlpost-sidecar listening")
	if err := http.Serve(ln, r); err != nil {
		logger.Fatal().Err(err).Msg("serve failed")
	}
}
