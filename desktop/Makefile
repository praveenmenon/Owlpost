# DataHopper Desktop Makefile

.PHONY: help install build dev dev-web clean package

# Default target
help:
	@echo "DataHopper Desktop - Available targets:"
	@echo "  install    - Install dependencies"
	@echo "  build      - Build TypeScript to JavaScript"
	@echo "  dev        - Run Electron with existing dev server"
	@echo "  dev-web    - Start both web dev server and Electron"
	@echo "  clean      - Clean build artifacts"
	@echo "  package    - Build and package the app"
	@echo "  run        - Build and run Electron (production mode)"

# Install dependencies
install:
	npm install

# Build TypeScript to JavaScript
build:
	npm run build

# Run Electron (assumes web dev server is already running)
dev:
	npm run dev

# Start both web dev server and Electron
dev-web:
	npm run dev:with-web

# Clean build artifacts
clean:
	rm -rf dist/
	rm -rf node_modules/

# Package the app for distribution
package:
	npm run package

# Build and run in production mode (loads built files)
run: build
	npm run dev

# Full development setup
setup: install build
	@echo "Desktop app ready! Run 'make dev-web' to start development."

