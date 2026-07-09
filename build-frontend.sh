#!/bin/bash
set -euo pipefail

# Build frontend with GA4 measurement ID replacement
# Usage: ./build-frontend.sh [dev|test|prod]

ENV=${1:-dev}

case $ENV in
  dev)
    GA4_ID=${GA4_DEV_ID:-}
    echo "Building Owlpost frontend for development..."
    ;;
  test)
    GA4_ID=${GA4_TEST_ID:-}
    echo "Building Owlpost frontend for test..."
    ;;
  prod)
    GA4_ID=${GA4_PROD_ID:-}
    echo "Building Owlpost frontend for production..."
    ;;
  *)
    echo "Usage: $0 [dev|test|prod]"
    exit 1
    ;;
esac

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=scripts/verify-web3forms-build-env.sh
source "$SCRIPT_DIR/scripts/verify-web3forms-build-env.sh"

# Build the frontend (pass public VITE_* tokens from env so CI/local can set them)
cd frontend
npm ci
VITE_DEPLOY_ENV="$ENV" \
VITE_GA4_MEASUREMENT_ID="$GA4_ID" \
VITE_CANNY_BOARD_BUGS="${VITE_CANNY_BOARD_BUGS:-}" \
VITE_CANNY_BOARD_FEATURES="${VITE_CANNY_BOARD_FEATURES:-}" \
VITE_CANNY_BOARD_CONTACT="${VITE_CANNY_BOARD_CONTACT:-}" \
VITE_WEB3FORMS_ACCESS_KEY="${VITE_WEB3FORMS_ACCESS_KEY:-}" \
npm run build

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
