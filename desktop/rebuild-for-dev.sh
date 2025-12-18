#!/bin/bash
set -e

# Script to rebuild desktop app pointing to dev backend
# Usage: ./rebuild-for-dev.sh <DESKTOP_API_URL>
#
# Example:
#   ./rebuild-for-dev.sh https://api-dev.datahopper.com

if [ -z "$1" ]; then
  echo "Error: Please provide your dev backend URL"
  echo "Usage: ./rebuild-for-dev.sh <DESKTOP_API_URL>"
  echo ""
  echo "Example:"
  echo "  ./rebuild-for-dev.sh https://api-dev.datahopper.com"
  exit 1
fi

DESKTOP_API_URL="$1"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DESKTOP_DIR="$SCRIPT_DIR"
DIST_DIR="$DESKTOP_DIR/dist"
APP_NAME="DataHopper"
APP_PATH="/Applications/${APP_NAME}.app"

echo "=========================================="
echo "Rebuilding Desktop App for Dev"
echo "Backend URL: $DESKTOP_API_URL"
echo "=========================================="
echo ""

# Step 0: Clean dist folder
echo "Step 0: Cleaning dist folder..."
cd "$DESKTOP_DIR"
if [ -d "$DIST_DIR" ]; then
  rm -rf "$DIST_DIR"/*
  echo "✓ Dist folder cleaned"
else
  mkdir -p "$DIST_DIR"
  echo "✓ Dist folder created"
fi
echo ""

# Step 1: Rebuild frontend
echo "Step 1: Building frontend..."
cd "$DESKTOP_DIR/../frontend"
export BUILD_TARGET=desktop
export VITE_DEPLOY_ENV=dev
npm run build
echo "✓ Frontend built"
echo ""

# Step 2: Build desktop TypeScript with env injection
echo "Step 2: Building desktop app..."
cd "$DESKTOP_DIR"
export DESKTOP_API_URL="$DESKTOP_API_URL"
npm run build
echo "✓ Desktop app compiled"
echo ""

# Step 3: Package the app
echo "Step 3: Packaging app (.dmg)..."
npm run package
echo "✓ App packaged"
echo ""

# Step 4: Uninstall old app from Applications
echo "Step 4: Uninstalling old app..."
if [ -d "$APP_PATH" ]; then
  echo "Found existing app at $APP_PATH, removing..."
  rm -rf "$APP_PATH"
  echo "✓ Old app uninstalled"
else
  echo "No existing app found at $APP_PATH"
fi
echo ""

# Step 5: Find and install the new DMG
echo "Step 5: Installing new app..."
DMG_FILE=$(find "$DIST_DIR" -name "DataHopper-*.dmg" -type f | head -n 1)

if [ -z "$DMG_FILE" ]; then
  echo "❌ Error: DMG file not found in dist folder"
  echo "Available files in dist:"
  ls -la "$DIST_DIR" || true
  exit 1
fi

echo "Found DMG: $DMG_FILE"
echo "Opening DMG for installation..."
open "$DMG_FILE"

echo ""
echo "=========================================="
echo "Done! Please complete the installation:"
echo "1. Drag DataHopper.app to Applications folder in the DMG window"
echo "2. Eject the DMG when done"
echo ""
echo "DMG location: $DMG_FILE"
echo "=========================================="



