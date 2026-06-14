package migrate

import (
	"fmt"
	"os"
	"testing"
)

func TestMain(m *testing.M) {
	if os.Getenv("INTEGRATION_DB") == "1" {
		dsn := IntegrationDatabaseURL()
		if err := EnsureIntegrationTestDatabase(dsn); err != nil {
			fmt.Fprintf(os.Stderr, "integration test database setup failed: %v\n", err)
			os.Exit(1)
		}
		if _, err := RunMigrationsFromDir(dsn, backendMigrationsDirFromHere()); err != nil {
			fmt.Fprintf(os.Stderr, "integration migrations failed: %v\n", err)
			os.Exit(1)
		}
	}
	os.Exit(m.Run())
}
