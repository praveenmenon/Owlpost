.PHONY: help build clean test dev backend frontend desktop db-migrate check-dev-config wait-for-backend install-deps install-frontend-deps install-desktop-deps check audit audit-backend audit-frontend audit-desktop check-desktop-pack ci ci-strict check-backend-strict check-frontend-strict check-mod-tidy

# Default target
help:
	@echo "Owlpost - Available commands:"
	@echo ""
	@echo "Development:"
	@echo "  dev          - Start both backend and frontend in development mode"
	@echo "  backend      - Start only the backend server"
	@echo "  frontend     - Start only the frontend dev server"
	@echo "  desktop      - Run pending DB migrations, then start backend, frontend, and desktop app"
	@echo "  db-migrate   - Check and apply pending PostgreSQL migrations (uses backend/etc/config/config.dev.env)"
	@echo ""
	@echo "Building:"
	@echo "  build        - Build both backend binary and frontend assets"
	@echo "  build-backend - Build only the backend binary"
	@echo "  build-frontend - Build only the frontend assets"
	@echo "  build-frontend-dev - Build frontend for development with GA4"
	@echo "  build-frontend-test - Build frontend for test with GA4"
	@echo "  build-frontend-prod - Build frontend for production with GA4"
	@echo ""
	@echo "Testing:"
	@echo "  test         - Run all tests (backend + frontend)"
	@echo "  test-backend - Run backend tests"
	@echo "  test-frontend - Run frontend tests"
	@echo ""
	@echo "Quality:"
	@echo "  check        - Run all pre-commit checks (typecheck, lint, build) - RECOMMENDED before push"
	@echo "  ci           - Full local gate: check + test + audit"
	@echo "  ci-strict    - Deep validation: backend race tests + mod tidy, frontend lint/test/build, desktop pack, audits"
	@echo "  check-frontend - TypeScript and ESLint checks for frontend"
	@echo "  check-desktop - TypeScript check for desktop"
	@echo "  check-desktop-pack - Verify desktop electron-builder pack (schema/deps); builds frontend+desktop if needed"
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

desktop: db-migrate check-dev-config install-desktop-deps
	@echo "Starting Owlpost backend, frontend, and desktop app..."
	@echo "Backend will run on port 8080"
	@echo "Frontend dev server will run on port 3000"
	@echo ""
	@echo "Building desktop TypeScript..."
	@cd desktop && npm run build
	@echo ""
	@cd backend && go run ./cmd/api & \
	$(MAKE) wait-for-backend && \
	cd desktop && npm run dev:with-web

# Google Analytics 4 Measurement IDs
GA4_DEV_ID ?= # leaving empty for dev
GA4_TEST_ID ?= # leaving empty for test (analytics prod-only)
GA4_PROD_ID ?= G-DRZ476XS3N

# Building
build: build-backend build-frontend

build-backend:
	@echo "Building Owlpost backend..."
	@mkdir -p dist
	@cd backend && go build -o ../dist/owlpost ./cmd/api
	@echo "Backend binary built: dist/owlpost"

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
test: test-backend test-frontend

test-backend:
	@echo "Running backend tests..."
	@cd backend && go test -v ./...

test-frontend:
	@echo "Running frontend tests..."
	@cd frontend && npx vitest run

# Dependencies
install-deps:
	@echo "Installing Go dependencies..."
	@cd backend && go mod download

install-frontend-deps:
	@echo "Installing frontend dependencies..."
	@cd frontend && npm install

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

# Run all checks (mimics CI pipeline)
check: check-backend check-frontend check-desktop check-desktop-pack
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
	@if [ ! -f desktop/dist/main.js ]; then \
		echo "Building desktop for pack check..."; \
		cd desktop && npm run build; \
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
	@cd backend && go build -o /dev/null ./cmd/api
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
	@cd backend && GOTOOLCHAIN=go1.25.11 go vet ./...
	@echo "✓ Go vet passed"
	@cd backend && GOTOOLCHAIN=go1.25.11 go run golang.org/x/vuln/cmd/govulncheck@latest ./...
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