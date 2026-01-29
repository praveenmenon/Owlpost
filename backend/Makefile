# Owlpost Backend Makefile

# Database migrations
.PHONY: migrate-up migrate-down migrate-force migrate-version migrate-create migrate-reset migrate-status

# Load environment variables from config
include etc/config/config.dev.env
export

# Database URL - use environment variable or default
DATABASE_URL ?= postgres://datahopper:datahopper@localhost:5432/datahopper?sslmode=disable

# Migration commands
migrate-up:
	@echo "Running database migrations..."
	migrate -path migrations -database "$(DATABASE_URL)" up

migrate-down:
	@echo "Rolling back last migration..."
	migrate -path migrations -database "$(DATABASE_URL)" down

migrate-force:
	@echo "Forcing migration version to $(VERSION)..."
	migrate -path migrations -database "$(DATABASE_URL)" force $(VERSION)

migrate-version:
	@echo "Current migration version:"
	migrate -path migrations -database "$(DATABASE_URL)" version

migrate-create:
	@echo "Creating new migration: $(NAME)..."
	migrate create -ext sql -dir migrations -seq $(NAME)

# Development helpers
migrate-reset:
	@echo "Resetting database (down all, then up all)..."
	migrate -path migrations -database "$(DATABASE_URL)" down -all
	migrate -path migrations -database "$(DATABASE_URL)" up

migrate-status:
	@echo "Migration status:"
	migrate -path migrations -database "$(DATABASE_URL)" version

# Build and run commands
.PHONY: build run run-with-redis test clean redis redis-stop

build:
	@echo "Building backend..."
	go build -o bin/datahopper ./cmd/api

run:
	@echo "Running backend..."
	go run ./cmd/api

# Redis (for rate limiting) - optional for local dev
redis:
	@echo "Starting Redis on port 6379..."
	@docker run -d --name datahopper-redis -p 6379:6379 redis:7-alpine 2>/dev/null || (docker start datahopper-redis 2>/dev/null && echo "Started existing container") || true

redis-stop:
	@docker stop datahopper-redis 2>/dev/null || true
	@docker rm datahopper-redis 2>/dev/null || true
	@echo "Redis stopped."

# Run backend with local Redis (start Redis first: make redis; set REDIS_URL in config.dev.env or here)
run-with-redis:
	@echo "Running backend with REDIS_URL=redis://localhost:6379..."
	REDIS_URL=redis://localhost:6379 go run ./cmd/api

test:
	@echo "Running tests..."
	go test ./...

clean:
	@echo "Cleaning build artifacts..."
	rm -rf bin/

# Install golang-migrate (if not installed)
install-migrate:
	@echo "Installing golang-migrate..."
	@if ! command -v migrate >/dev/null 2>&1; then \
		curl -L https://github.com/golang-migrate/migrate/releases/download/v4.17.0/migrate.darwin-amd64.tar.gz | tar xvz && \
		sudo mv migrate /usr/local/bin/migrate; \
	else \
		echo "golang-migrate is already installed"; \
	fi

# Setup development environment
setup:
	@echo "Setting up development environment..."
	@$(MAKE) install-migrate
	@$(MAKE) migrate-up

help:
	@echo "Available commands:"
	@echo "  migrate-up       - Run all pending migrations"
	@echo "  migrate-down     - Rollback last migration"
	@echo "  migrate-force    - Force set migration version (VERSION=1)"
	@echo "  migrate-version  - Show current migration version"
	@echo "  migrate-create   - Create new migration (NAME=migration_name)"
	@echo "  migrate-reset    - Reset database (down all, then up all)"
	@echo "  migrate-status   - Show migration status"
	@echo "  install-migrate  - Install golang-migrate tool"
	@echo "  setup            - Setup development environment"
	@echo "  build            - Build backend binary"
	@echo "  run              - Run backend"
	@echo "  run-with-redis   - Run backend with REDIS_URL=redis://localhost:6379 (start Redis first: make redis)"
	@echo "  redis            - Start Redis in Docker for rate limiting"
	@echo "  redis-stop       - Stop and remove Redis container"
	@echo "  test             - Run tests"
	@echo "  clean            - Clean build artifacts"
