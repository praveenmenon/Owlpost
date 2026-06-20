package dbmigrate

import (
	"fmt"
	"os"
	"testing"

	"github.com/praveenmenon/Owlpost/backend/internal/database/integration"
)

func TestMain(m *testing.M) {
	if os.Getenv("INTEGRATION_DB") == "1" {
		dsn := integration.IntegrationDatabaseURL()
		if err := integration.EnsureIntegrationTestDatabase(dsn); err != nil {
			fmt.Fprintf(os.Stderr, "integration test database setup failed: %v\n", err)
			os.Exit(1)
		}
		if _, err := RunMigrationsFromDir(dsn, integration.MigrationsDir()); err != nil {
			fmt.Fprintf(os.Stderr, "integration migrations failed: %v\n", err)
			os.Exit(1)
		}
	}
	os.Exit(m.Run())
}
