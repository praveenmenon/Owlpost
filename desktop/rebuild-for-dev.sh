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
echo "=========================================="
echo "Rebuilding Desktop App for Dev"
echo "Backend URL: $DESKTOP_API_URL"
echo "=========================================="
echo ""

# Step 1: Rebuild frontend (already done, but doing again to be safe)
echo "Step 1: Building frontend..."
cd ../frontend
export BUILD_TARGET=desktop
export VITE_DEPLOY_ENV=dev
npm run build
echo "✓ Frontend built"
echo ""

# Step 2: Build desktop TypeScript with env injection
echo "Step 2: Building desktop app..."
cd ../desktop
export DESKTOP_API_URL="$DESKTOP_API_URL"
npm run build
echo "✓ Desktop app compiled"
echo ""

# Step 3: Package the app
echo "Step 3: Packaging app (.dmg)..."
npm run package
echo "✓ App packaged"
echo ""

echo "=========================================="
echo "Done! Install the app from:"
echo "desktop/dist/DataHopper-*.dmg"
echo "=========================================="



