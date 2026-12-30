.PHONY: help build clean test dev backend frontend desktop db-migrate db-migrate-soft check-dev-config check-dev-config-soft ensure-dev-db wait-for-backend install-deps install-frontend-deps install-desktop-deps build-sidecar build-cli stage-cli-archives test-desktop check audit audit-backend audit-frontend audit-desktop check-desktop-pack ci ci-strict check-backend-strict check-frontend-strict check-mod-tidy

# Default target
help:
	@echo "Owlpost - Available commands:"
	@echo ""
	@echo "Development:"
	@echo "  dev          - Start both backend and frontend in development mode"
	@echo "  backend      - Start only the backend server"
	@echo "  frontend     - Start only the frontend dev server"
	@echo "  desktop      - Build sidecar + desktop, then start frontend, Electron, and optional cloud backend"
	@echo "  db-migrate   - Check and apply pending PostgreSQL migrations (uses backend/etc/config/config.dev.env)"
	@echo ""
	@echo "Building:"
	@echo "  build        - Build both backend binary and frontend assets"
	@echo "  build-backend - Build only the backend binary"
	@echo "  build-cli    - Cross-compile static owlpost CLI archives into dist/cli/"
	@echo "  stage-cli-archives - Copy dist/cli archives into DEST for a desktop release"
	@echo "  build-frontend - Build only the frontend assets"
	@echo "  build-frontend-dev - Build frontend for development with GA4"
	@echo "  build-frontend-test - Build frontend for test with GA4"
	@echo "  build-frontend-prod - Build frontend for production with GA4"
	@echo ""
	@echo "Testing:"
	@echo "  test         - Run all tests (backend + frontend)"
	@echo "  test-backend - Run backend tests"
	@echo "  test-frontend - Run frontend tests"
	@echo "  test-desktop  - Run desktop unit tests (workspace core, startup routing, auth)"
	@echo ""
	@echo "Quality:"
	@echo "  check        - Run pre-push checks (backend, frontend, desktop typecheck) - fast"
	@echo "  ci           - Full local gate: check + test + audit"
	@echo "  ci-strict    - Deep validation: backend race tests + mod tidy, frontend lint/test/build, desktop pack, audits"
	@echo "  check-frontend - TypeScript and ESLint checks for frontend"
	@echo "  check-desktop - TypeScript check for desktop"
	@echo "  check-desktop-pack - Full electron-builder pack (slow; run before desktop releases)"
	@echo "  check-backend - Go vet and build check for backend"
	@echo ""
	@echo "Security:"
	@echo "  audit        - Run all vulnerability checks (backend + frontend + desktop)"
	@echo "  audit-backend - Go vulnerability checks (govulncheck)"
	@echo "  audit-frontend - npm audit for frontend"
	@echo "  audit-desktop - npm audit for desktop"
	@echo ""
	@echo "Dependencies:"
	@echo "  install-deps - Install Go dependencies"
	@echo "  install-frontend-deps - Install frontend dependencies"
	@echo "  install-desktop-deps  - Install desktop dependencies (if missing)"
	@echo ""
	@echo "Utilities:"
	@echo "  clean        - Clean build artifacts"
	@echo "  fmt          - Format Go code"
	@echo "  lint         - Lint Go code"

# Development
dev:
	@echo "Starting Owlpost backend and frontend..."
	@cd backend && go run ./cmd/api & \
	cd frontend && npm run dev

backend:
	@echo "Starting Owlpost backend..."
	@cd backend && go run ./cmd/api

frontend:
	@echo "Starting Owlpost frontend..."
	@cd frontend && npm run dev

db-migrate:
	@echo "Checking database migrations..."
	@cd backend && go run ./cmd/migrate

check-dev-config:
	@if [ ! -f backend/etc/config/config.dev.env ]; then \
		echo "❌ Missing backend/etc/config/config.dev.env"; \
		echo "   cp backend/etc/config/config.dev.env.template backend/etc/config/config.dev.env"; \
		echo "   Then add your Auth0 credentials and SESSION_SECRET."; \
		exit 1; \
	fi

wait-for-backend:
	@echo "Waiting for backend on http://localhost:8080..."
	@i=0; \
	while [ $$i -lt 20 ]; do \
		if curl -sf http://localhost:8080/health >/dev/null 2>&1; then \
			echo "✓ Backend is ready"; \
			exit 0; \
		fi; \
		i=$$((i + 1)); \
		sleep 1; \
	done; \
	echo "❌ Backend did not start on http://localhost:8080"; \
	echo "   Check backend/etc/config/config.dev.env (Auth0 + SESSION_SECRET)."; \
	echo "   Run 'make backend' in another terminal to see startup errors."; \
	exit 1

check-dev-config-soft:
	@if [ ! -f backend/etc/config/config.dev.env ]; then \
		echo "ℹ️  backend/etc/config/config.dev.env not found — guest-local desktop only."; \
		echo "   For sign-in against cloud API: cp backend/etc/config/config.dev.env.template backend/etc/config/config.dev.env"; \
	fi

ensure-dev-db:
	@if [ ! -f backend/etc/config/config.dev.env ]; then exit 0; fi; \
	if ! command -v docker >/dev/null 2>&1; then \
		echo "⚠️  Docker not installed — skipping PostgreSQL (guest-local desktop still works)"; \
		exit 0; \
	fi; \
	if ! docker info >/dev/null 2>&1; then \
		echo "⚠️  Docker daemon not running — skipping PostgreSQL (start Docker Desktop for sign-in, or use guest-local mode)"; \
		exit 0; \
	fi; \
	if docker compose ps --status running db 2>/dev/null | grep -q db; then exit 0; fi; \
	if ! grep -Eq 'DATABASE_URL=postgres://.*@(localhost|127\.0\.0\.1)|DB_DSN=postgres://.*@(localhost|127\.0\.0\.1)' backend/etc/config/config.dev.env 2>/dev/null; then exit 0; fi; \
	echo "Starting PostgreSQL (docker compose db)..."; \
	if ! docker compose up -d db; then \
		echo "⚠️  Could not start PostgreSQL — continuing without local DB (guest-local desktop still works)"; \
		exit 0; \
	fi; \
	i=0; \
	while [ $$i -lt 45 ]; do \
		if docker compose exec -T db pg_isready -U datahopper -d datahopper >/dev/null 2>&1; then \
			echo "✓ PostgreSQL is ready"; \
			exit 0; \
		fi; \
		i=$$((i + 1)); \
		sleep 1; \
	done; \
	echo "⚠️  PostgreSQL did not become ready in time; migrations/backend may fail"

db-migrate-soft:
	@if [ -f backend/etc/config/config.dev.env ]; then \
		cd backend && go run ./cmd/migrate || echo "⚠️  Database migrations skipped (is PostgreSQL running?)"; \
	fi

# One-command desktop dev: sidecar + Electron + frontend; cloud backend when config.dev.env exists.
desktop: install-frontend-deps install-desktop-deps build-sidecar check-dev-config-soft
	@echo "Starting Owlpost desktop dev stack..."
	@echo "  • Sidecar:    desktop/dist/sidecar/owlpost-sidecar (spawned by Electron)"
	@echo "  • Frontend:   http://localhost:3000"
	@echo "  • Guest data: ~/OwlPost/"
	@echo ""
	@echo "Building desktop TypeScript..."
	@cd desktop && npm run build
	@echo ""
	@$(MAKE) -s ensure-dev-db
	@$(MAKE) -s db-migrate-soft
	@if [ -f backend/etc/config/config.dev.env ]; then \
		echo "Starting cloud backend on :8080 (for sign-in)..."; \
		(cd backend && exec go run ./cmd/api) & \
		backend_pid=$$!; \
		if ! $(MAKE) wait-for-backend; then \
			echo "⚠️  Backend not available — stopping spawned backend and continuing in guest-local mode"; \
			kill $$backend_pid 2>/dev/null || true; \
			pkill -P $$backend_pid 2>/dev/null || true; \
			wait $$backend_pid 2>/dev/null || true; \
		fi; \
	fi
	@cd desktop && npm run dev:with-web

# Google Analytics 4 Measurement IDs
GA4_DEV_ID ?= # leaving empty for dev
GA4_TEST_ID ?= # leaving empty for test (analytics prod-only)
GA4_PROD_ID ?= # set GA4_PROD_ID in the environment for production builds

# Building
build: build-backend build-frontend

build-backend:
	@echo "Building Owlpost backend..."
	@mkdir -p dist
	@cd backend && go build -o ../dist/owlpost ./cmd/api
	@echo "Backend binary built: dist/owlpost"

build-sidecar:
	@echo "Building Owlpost sidecar binaries..."
	@mkdir -p desktop/dist/sidecar
ifeq ($(OS),Windows_NT)
	@cd backend && go build -o ../desktop/dist/sidecar/owlpost-sidecar.exe ./cmd/sidecar
	@cd backend && go build -o ../desktop/dist/sidecar/hello-sidecar.exe ./cmd/hello-sidecar
else
	@cd backend && go build -o ../desktop/dist/sidecar/owlpost-sidecar ./cmd/sidecar
	@cd backend && go build -o ../desktop/dist/sidecar/hello-sidecar ./cmd/hello-sidecar
endif
	@echo "Sidecar binaries built: desktop/dist/sidecar/"

build-cli:
	@echo "Building static owlpost CLI archives..."
	@./scripts/build-cli-archives.sh
	@echo "CLI archives built: dist/cli/"

# owlpost-ops: copy dist/cli into ARTIFACTS_DIR (merged desktop/release/) before publish-github-release.js
stage-cli-archives:
	@./scripts/stage-cli-archives.sh

build-frontend:
	@echo "Building Owlpost frontend..."
	@cd frontend && npm run build
	@echo "Frontend built: frontend/dist/"

build-frontend-dev:
	@echo "Building Owlpost frontend for development..."
	@cd frontend && VITE_GA4_MEASUREMENT_ID=$(GA4_DEV_ID) npm run build
	@if [ -n "$(GA4_DEV_ID)" ] && [ "$(GA4_DEV_ID)" != "G-XXXXXXXXXX" ]; then \
		sed -i.bak 's/%VITE_GA4_MEASUREMENT_ID%/$(GA4_DEV_ID)/g' frontend/dist/index.html && \
		rm -f frontend/dist/index.html.bak; \
		echo "GA4 enabled for dev with ID: $(GA4_DEV_ID)"; \
	else \
		sed -i.bak 's/%VITE_GA4_MEASUREMENT_ID%//g' frontend/dist/index.html && \
		rm -f frontend/dist/index.html.bak; \
		echo "GA4 disabled for dev (no measurement ID)"; \
	fi
	@echo "Frontend built: frontend/dist/"

build-frontend-test:
	@echo "Building Owlpost frontend for test..."
	@cd frontend && VITE_GA4_MEASUREMENT_ID=$(GA4_TEST_ID) npm run build
	@if [ -n "$(GA4_TEST_ID)" ] && [ "$(GA4_TEST_ID)" != "G-XXXXXXXXXX" ]; then \
		sed -i.bak 's/%VITE_GA4_MEASUREMENT_ID%/$(GA4_TEST_ID)/g' frontend/dist/index.html && \
		rm -f frontend/dist/index.html.bak; \
		echo "GA4 enabled for test with ID: $(GA4_TEST_ID)"; \
	else \
		sed -i.bak 's/%VITE_GA4_MEASUREMENT_ID%//g' frontend/dist/index.html && \
		rm -f frontend/dist/index.html.bak; \
		echo "GA4 disabled for test (no measurement ID)"; \
	fi
	@echo "Frontend built: frontend/dist/"

build-frontend-prod:
	@echo "Building Owlpost frontend for production..."
	@cd frontend && VITE_GA4_MEASUREMENT_ID=$(GA4_PROD_ID) npm run build
	@if [ -n "$(GA4_PROD_ID)" ] && [ "$(GA4_PROD_ID)" != "G-XXXXXXXXXX" ]; then \
		sed -i.bak 's/%VITE_GA4_MEASUREMENT_ID%/$(GA4_PROD_ID)/g' frontend/dist/index.html && \
		rm -f frontend/dist/index.html.bak; \
		echo "GA4 enabled for prod with ID: $(GA4_PROD_ID)"; \
	else \
		sed -i.bak 's/%VITE_GA4_MEASUREMENT_ID%//g' frontend/dist/index.html && \
		rm -f frontend/dist/index.html.bak; \
		echo "GA4 disabled for prod (no measurement ID)"; \
	fi
	@echo "Frontend built: frontend/dist/"

# Testing
test: test-backend test-frontend test-desktop

test-backend:
	@echo "Running backend tests..."
	@cd backend && go test ./...

test-frontend:
	@echo "Running frontend tests..."
	@cd frontend && npx vitest run

test-desktop: install-desktop-deps
	@echo "Running desktop tests..."
	@cd desktop && npm run test:workspace
	@cd desktop && node scripts/cli-install.test.js
	@cd desktop && node scripts/fixture-export.test.js
	@cd desktop && node scripts/startup-route.test.js
	@cd desktop && node scripts/auth-handoff.test.js
	@cd desktop && node scripts/deep-link.test.js
	@cd desktop && node scripts/publish-github-release.test.js

# Dependencies
install-deps:
	@echo "Installing Go dependencies..."
	@cd backend && go mod download

install-frontend-deps:
	@echo "Installing frontend dependencies..."
	@cd frontend && npm ci

install-desktop-deps:
	@if [ ! -d desktop/node_modules/@grpc/grpc-js ]; then \
		echo "Installing desktop dependencies..."; \
		cd desktop && npm install; \
	fi

# Utilities
clean:
	@echo "Cleaning build artifacts..."
	@rm -rf dist/
	@rm -rf frontend/dist/
	@go clean -cache

fmt:
	@echo "Formatting Go code..."
	@go fmt ./backend/...

lint:
	@echo "Linting Go code..."
	@if command -v golint >/dev/null 2>&1; then \
		golint ./backend/...; \
	else \
		echo "golint not found. Install with: go install golang.org/x/lint/golint@latest"; \
	fi

# Docker
docker-build:
	@echo "Building Docker image..."
	@docker build -t owlpost .

docker-run:
	@echo "Running Owlpost in Docker..."
	@docker run -p 8080:8080 owlpost

# Install development tools
install-tools:
	@echo "Installing development tools..."
	@cd backend && go install golang.org/x/lint/golint@latest
	@cd backend && go install github.com/golangci/golangci-lint/cmd/golangci-lint@latest
	@cd backend && go install golang.org/x/vuln/cmd/govulncheck@latest

# Run with hot reload (requires air)
dev-backend:
	@if command -v air >/dev/null 2>&1; then \
		air; \
	else \
		echo "air not found. Install with: go install github.com/cosmtrek/air@latest"; \
		echo "Falling back to regular go run..."; \
		cd backend && go run ./cmd/api; \
	fi

# ============================================================================
# Pre-commit / CI Checks - Run these before pushing to catch errors early
# ============================================================================

# Run all checks (mimics CI pipeline; desktop pack is in ci-strict / check-desktop-pack)
check: check-backend check-frontend check-desktop
	@echo ""
	@echo "✅ All checks passed! Safe to push."

# Frontend checks (TypeScript + ESLint)
check-frontend:
	@echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
	@echo "🔍 Checking frontend (TypeScript + ESLint)..."
	@echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
	@cd frontend && npm run typecheck
	@echo "✓ Frontend TypeScript check passed"
	@cd frontend && npm run lint 2>/dev/null || echo "⚠️  ESLint not configured or has warnings (non-blocking)"
	@echo "✓ Frontend checks complete"
	@echo ""

# Desktop checks (TypeScript)
check-desktop:
	@echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
	@echo "🔍 Checking desktop (TypeScript)..."
	@echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
	@cd desktop && npx tsc --noEmit
	@echo "✓ Desktop TypeScript check passed"
	@echo ""

# Desktop pack check (electron-builder --dir): catches schema/dep issues e.g. ajv/ajv-keywords
# Builds frontend and desktop if missing so this check always runs in make check (not silently skipped).
check-desktop-pack:
	@echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
	@echo "🔍 Checking desktop pack (electron-builder)..."
	@echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
	@if [ ! -f frontend/dist/index.html ]; then \
		echo "Building frontend for desktop pack check..."; \
		$(MAKE) -s build-frontend; \
	fi
	@if [ ! -f desktop/out/main.js ]; then \
		echo "Building desktop for pack check..."; \
		cd desktop && npm run build; \
	fi
	@if [ ! -f desktop/dist/sidecar/owlpost-sidecar ] && [ ! -f desktop/dist/sidecar/owlpost-sidecar.exe ]; then \
		echo "Building sidecar binaries for pack check..."; \
		$(MAKE) -s build-sidecar; \
	fi
	@cd desktop && SKIP_SIGNING_ASSETS=1 CSC_IDENTITY_AUTO_DISCOVERY=false CSC_LINK= CSC_KEY_PASSWORD= APPLE_ID= APPLE_APP_SPECIFIC_PASSWORD= APPLE_TEAM_ID= DH_APPLE_ID= DH_APPLE_APP_SPECIFIC_PASSWORD= DH_APPLE_TEAM_ID= node scripts/run-electron-builder.js --dir --config.mac.identity=null && echo "✓ Desktop pack check passed"
	@echo ""

# Backend checks (Go vet + build)
check-backend:
	@echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
	@echo "🔍 Checking backend (Go vet + build)..."
	@echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
	@cd backend && go vet ./...
	@echo "✓ Go vet passed"
	@cd backend && go build -o /dev/null ./cmd/api
	@echo "✓ Backend build check passed"
	@cd backend && go build -o /dev/null ./cmd/owlpost
	@echo "✓ CLI build check passed"
	@echo ""

# Quick check (frontend + desktop only, faster)
check-quick: check-frontend check-desktop
	@echo ""
	@echo "✅ Quick checks passed!"

# Full build check (actually builds everything)
check-build: check
	@echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
	@echo "🏗️  Running full build..."
	@echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
	@cd frontend && npm run build
	@echo "✓ Frontend build passed"
	@cd desktop && npm run build
	@echo "✓ Desktop build passed"
	@cd backend && go build -o /dev/null ./cmd/api
	@echo "✓ Backend build passed"
	@echo ""
	@echo "✅ Full build check passed!"

# ============================================================================
# CI Gates
# ============================================================================

# Full local gate: static checks, tests, and security audits
ci: check test audit
	@echo ""
	@echo "✅ CI gate passed! All checks, tests, and audits succeeded."

# Deep validation: race detector, strict lint, build verification, module drift check
# (backend + frontend tests run inside check-*-strict; no separate make test to avoid duplicate runs)
ci-strict: check-backend-strict check-frontend-strict check-desktop check-desktop-pack audit
	@echo ""
	@echo "✅ CI strict gate passed! All deep checks succeeded."

# Backend strict checks: vet + race tests + module drift
check-backend-strict:
	@echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
	@echo "🔍 Checking backend (strict: vet + race + mod tidy)..."
	@echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
	@cd backend && go vet ./...
	@echo "✓ Go vet passed"
	@cd backend && go build -o /dev/null ./cmd/api ./cmd/owlpost
	@echo "✓ Backend build check passed"
	@$(MAKE) -s check-mod-tidy
	@cd backend && go test -race ./...
	@echo "✓ Backend tests (race detector) passed"
	@echo "✓ Backend strict checks passed"
	@echo ""

# Frontend strict checks: typecheck + lint (blocking) + tests + build
check-frontend-strict:
	@echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
	@echo "🔍 Checking frontend (strict: typecheck + lint + test + build)..."
	@echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
	@cd frontend && npm run typecheck
	@echo "✓ Frontend TypeScript check passed"
	@cd frontend && npm run lint 2>&1; lint_exit=$$?; \
	if [ $$lint_exit -eq 0 ]; then echo "✓ Frontend ESLint passed (strict/blocking)"; \
	elif [ $$lint_exit -eq 1 ]; then echo "✗ ESLint found violations" && exit 1; \
	else echo "✗ ESLint failed (exit $$lint_exit) – fix config or dependencies" && exit 1; fi
	@cd frontend && npx vitest run
	@echo "✓ Frontend tests passed"
	@cd frontend && npm run build
	@echo "✓ Frontend build passed"
	@echo ""

# Non-mutating go.mod/go.sum drift check
check-mod-tidy:
	@echo "Checking go.mod/go.sum consistency..."
	@cd backend && cp go.mod go.mod.bak && cp go.sum go.sum.bak
	@cd backend && go mod tidy
	@cd backend && diff -q go.mod go.mod.bak >/dev/null 2>&1 && diff -q go.sum go.sum.bak >/dev/null 2>&1 || \
		(echo "ERROR: go.mod or go.sum changed after 'go mod tidy'. Run 'cd backend && go mod tidy' and commit the result." && \
		 mv go.mod.bak go.mod && mv go.sum.bak go.sum && exit 1)
	@cd backend && rm -f go.mod.bak go.sum.bak
	@echo "✓ go.mod/go.sum are consistent"

# ============================================================================
# Security / Vulnerability Checks
# ============================================================================

audit: audit-backend audit-frontend audit-desktop
	@echo ""
	@echo "✅ All vulnerability checks passed!"

audit-backend:
	@echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
	@echo "🔒 Auditing backend (Go)..."
	@echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
	@cd backend && GOTOOLCHAIN=go1.26.10 go vet ./...
	@echo "✓ Go vet passed"
	@cd backend && GOTOOLCHAIN=go1.26.10 go run golang.org/x/vuln/cmd/govulncheck@latest ./...
	@echo "✓ Backend audit passed"
	@echo ""

audit-frontend:
	@echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
	@echo "🔒 Auditing frontend..."
	@echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
	@cd frontend && npm audit --audit-level=high
	@echo "✓ Frontend audit passed"
	@echo ""

audit-desktop:
	@echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
	@echo "🔒 Auditing desktop..."
	@echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
	@cd desktop && npm audit --audit-level=high
	@echo "✓ Desktop audit passed"
	@echo ""