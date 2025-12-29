#!/bin/bash
# Ad-hoc code signing for dev builds
# This makes the app openable on macOS without proper Developer ID signing

set -e

APP_PATH="$1"

if [ -z "$APP_PATH" ]; then
  echo "Usage: $0 <path-to-app>"
  exit 1
fi

if [ ! -d "$APP_PATH" ]; then
  echo "Error: App not found at $APP_PATH"
  exit 1
fi

echo "=================================="
echo "Ad-hoc signing dev build..."
echo "App: $APP_PATH"
echo "=================================="

# Ad-hoc sign the app (allows it to run without Developer ID)
codesign --force --deep --sign - "$APP_PATH"

echo "✓ App signed with ad-hoc signature"
echo "Note: Users will still need to right-click > Open on first launch"


