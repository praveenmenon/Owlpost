#!/usr/bin/env bash
# Verify Web3Forms access key is present for CI builds (contact form at /contact).
# The key is public in the frontend bundle; this only ensures deploy builds are configured.

if [ -n "${CI:-}" ] && [ -z "${VITE_WEB3FORMS_ACCESS_KEY:-}" ]; then
  echo "::error::VITE_WEB3FORMS_ACCESS_KEY is empty in the build environment."
  echo "::error::Add it under Settings → Environments → Secrets (dev / test / prod)."
  exit 1
fi

if [ -n "${VITE_WEB3FORMS_ACCESS_KEY:-}" ]; then
  echo "Web3Forms access key is set (length ${#VITE_WEB3FORMS_ACCESS_KEY})"
else
  echo "Web3Forms access key not set (contact form disabled in this build)"
fi
