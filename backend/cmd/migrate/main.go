package main

import (
	"context"
	"fmt"
	"os"

	"github.com/joho/godotenv"
	"github.com/praveenmenon/Owlpost/backend/internal/database/integration"
	"github.com/praveenmenon/Owlpost/backend/internal/dbmigrate"
)

func main() {
	_ = godotenv.Overload("etc/config/config.dev.env")
	_ = godotenv.Overload("../etc/config/config.dev.env")

	dsn := os.Getenv("DATABASE_URL")
	if dsn == "" {
		dsn = os.Getenv("DB_DSN")
	}
	if dsn == "" {
		fmt.Println("DATABASE_URL/DB_DSN not set; skipping migrations (backend will run without PostgreSQL persistence)")
		os.Exit(0)
	}

	migrationsDir := integration.DefaultMigrationsDir()
	if len(os.Args) > 1 && os.Args[1] != "" {
		migrationsDir = os.Args[1]
	}

	status, err := dbmigrate.GetStatus(context.Background(), dsn, migrationsDir)
	if err != nil {
		fmt.Fprintf(os.Stderr, "Failed to check migration status: %v\n", err)
		os.Exit(1)
	}

	if status.Dirty {
		fmt.Fprintf(os.Stderr, "Database migration version %d is dirty; fix manually before starting the app\n", status.CurrentVersion)
		os.Exit(1)
	}

	if !status.Pending {
		fmt.Printf("Database migrations up to date (version %d)\n", status.CurrentVersion)
		os.Exit(0)
	}

	fmt.Printf("Pending migrations detected (current=%d latest=%d); applying...\n",
		status.CurrentVersion, status.LatestVersion)

	applied, err := dbmigrate.RunMigrationsFromDir(dsn, migrationsDir)
	if err != nil {
		fmt.Fprintf(os.Stderr, "Failed to apply migrations: %v\n", err)
		os.Exit(1)
	}
	if applied {
		after, _ := dbmigrate.GetStatus(context.Background(), dsn, migrationsDir)
		fmt.Printf("Migrations applied successfully (now at version %d)\n", after.CurrentVersion)
	} else {
		fmt.Println("No migrations were applied")
	}
}
