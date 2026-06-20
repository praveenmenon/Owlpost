// owlpost-sidecar is the local loopback API for guest desktop mode (Phase 0).
package main

import (
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"os"

	"github.com/praveenmenon/Owlpost/backend/internal/obs"
	"github.com/praveenmenon/Owlpost/backend/internal/sidecarhttp"
)

func main() {
	logger := obs.NewLogger()
	state := sidecarhttp.NewState(logger)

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
