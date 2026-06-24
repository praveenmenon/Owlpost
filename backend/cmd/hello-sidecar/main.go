// hello-sidecar is a minimal loopback health server for the Phase 0 notarization spike.
// Replaced by owlpost-sidecar in production paths; kept for packaging validation.
package main

import (
	"encoding/json"
	"log"
	"net"
	"net/http"
	"os"
)

func main() {
	bind := os.Getenv("OWLPOST_BIND")
	if bind == "" {
		bind = "127.0.0.1:0"
	}
	ln, err := net.Listen("tcp", bind)
	if err != nil {
		log.Fatalf("listen: %v", err)
	}
	addr := ln.Addr().(*net.TCPAddr)
	port := addr.Port

	if portFile := os.Getenv("OWLPOST_PORT_FILE"); portFile != "" {
		payload, _ := json.Marshal(map[string]any{
			"port": port,
			"pid":  os.Getpid(),
		})
		if err := os.WriteFile(portFile, payload, 0o600); err != nil {
			log.Fatalf("write port file: %v", err)
		}
	}

	log.Printf("hello-sidecar listening on %s:%d", addr.IP, port)
	if err := http.Serve(ln, newHandler()); err != nil {
		log.Fatal(err)
	}
}
