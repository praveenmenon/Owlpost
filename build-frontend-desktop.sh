#!/bin/bash
set -euo pipefail

# Build frontend for Electron desktop with GA4 measurement ID replacement.
# Usage: ./build-frontend-desktop.sh [dev|test|prod]
# Env: GA4_DEV_ID, GA4_TEST_ID, GA4_PROD_ID (same as build-frontend.sh)

ENV=${1:-prod}

case $ENV in
  dev)
    GA4_ID=${GA4_DEV_ID:-}
    echo "Building Owlpost desktop frontend for development..."
    ;;
  test)
    GA4_ID=${GA4_TEST_ID:-}
    echo "Building Owlpost desktop frontend for test..."
    ;;
  prod)
    GA4_ID=${GA4_PROD_ID:-}
    echo "Building Owlpost desktop frontend for production..."
    ;;
  *)
    echo "Usage: $0 [dev|test|prod]"
    exit 1
    ;;
esac

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=scripts/verify-web3forms-build-env.sh
source "$SCRIPT_DIR/scripts/verify-web3forms-build-env.sh"

cd frontend

VITE_DEPLOY_ENV="$ENV" \
VITE_GA4_MEASUREMENT_ID="$GA4_ID" \
VITE_CANNY_BOARD_BUGS="${VITE_CANNY_BOARD_BUGS:-}" \
VITE_CANNY_BOARD_FEATURES="${VITE_CANNY_BOARD_FEATURES:-}" \
VITE_CANNY_BOARD_CONTACT="${VITE_CANNY_BOARD_CONTACT:-}" \
VITE_WEB3FORMS_ACCESS_KEY="${VITE_WEB3FORMS_ACCESS_KEY:-}" \
BUILD_TARGET=desktop \
APP_VERSION="${APP_VERSION:-}" \
npm run build:desktop

if [ -n "$GA4_ID" ] && [ "$GA4_ID" != "G-XXXXXXXXXX" ]; then
  sed -i.bak "s/%VITE_GA4_MEASUREMENT_ID%/$GA4_ID/g" dist/index.html
  rm -f dist/index.html.bak
  echo "GA4 enabled for desktop $ENV with ID: $GA4_ID"
else
  sed -i.bak 's/%VITE_GA4_MEASUREMENT_ID%//g' dist/index.html
  rm -f dist/index.html.bak
  echo "GA4 disabled for desktop $ENV (no measurement ID)"
fi

if [ -n "$GA4_ID" ] && [ "$GA4_ID" != "G-XXXXXXXXXX" ]; then
  if grep -q '%VITE_GA4_MEASUREMENT_ID%' dist/index.html; then
    echo "ERROR: GA4 placeholder still present in dist/index.html"
    exit 1
  fi
  if ! grep -q "$GA4_ID" dist/index.html; then
    echo "ERROR: GA4 measurement ID $GA4_ID not found in dist/index.html"
    exit 1
  fi
fi

echo "Desktop frontend built: frontend/dist/"
