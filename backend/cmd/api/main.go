package main

import (
	"fmt"
	"os"

	"github.com/datahopper/backend/internal/config"
	"github.com/datahopper/backend/internal/obs"
	"github.com/datahopper/backend/internal/server"
)

func main() {
	// Load configuration
	cfg, err := config.Load()
	if err != nil {
		fmt.Fprintf(os.Stderr, "Failed to load configuration: %v\n", err)
		os.Exit(1)
	}

	// Initialize logger
	logger := obs.NewLogger()
	logger.Info().Msg("Starting DataHopper backend...")

	// Create and start server
	srv := server.New(cfg, logger)
	if err := srv.Start(); err != nil {
		logger.Fatal().Err(err).Msg("Failed to start server")
	}
}