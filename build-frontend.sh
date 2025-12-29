#!/bin/bash
set -euo pipefail

# Build frontend with GA4 measurement ID replacement
# Usage: ./build-frontend.sh [dev|test|prod]

ENV=${1:-dev}

case $ENV in
  dev)
    GA4_ID=${GA4_DEV_ID:-}
    echo "Building DataHopper frontend for development..."
    ;;
  test)
    GA4_ID=${GA4_TEST_ID:-}
    echo "Building DataHopper frontend for test..."
    ;;
  prod)
    GA4_ID=${GA4_PROD_ID:-}
    echo "Building DataHopper frontend for production..."
    ;;
  *)
    echo "Usage: $0 [dev|test|prod]"
    exit 1
    ;;
esac

# Build the frontend
cd frontend
npm ci
VITE_DEPLOY_ENV="$ENV" VITE_GA4_MEASUREMENT_ID="$GA4_ID" npm run build

# Replace placeholder in built HTML
if [ -n "$GA4_ID" ] && [ "$GA4_ID" != "G-XXXXXXXXXX" ]; then
  sed -i.bak "s/%VITE_GA4_MEASUREMENT_ID%/$GA4_ID/g" dist/index.html
  rm -f dist/index.html.bak
  echo "GA4 enabled for $ENV with ID: $GA4_ID"
else
  sed -i.bak 's/%VITE_GA4_MEASUREMENT_ID%//g' dist/index.html
  rm -f dist/index.html.bak
  echo "GA4 disabled for $ENV (no measurement ID)"
fi

echo "Frontend built: frontend/dist/"
