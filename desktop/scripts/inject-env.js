#!/usr/bin/env node

/**
 * Inject environment variables into compiled JavaScript files.
 * This script replaces process.env.DESKTOP_API_URL with the actual string value
 * at build time, so the packaged app doesn't need to read config files at runtime.
 */

const fs = require('fs');
const path = require('path');
const {
  verifyDesktopApiInjection,
  isLocalApiUrl,
  isPackagedCiBuild,
  REQUIRED_FILES,
} = require('./verify-desktop-api-injection.js');

const DESKTOP_API_URL = process.env.DESKTOP_API_URL || '';
const DH_CHANNEL = process.env.DH_CHANNEL || 'dev';
const DEFAULT_URL = 'http://localhost:8080';
const packagedCiBuild = isPackagedCiBuild();

// Packaged CI builds must inject a real cloud API URL — never localhost.
if (packagedCiBuild && DESKTOP_API_URL.trim() === '') {
  console.error(
    '[inject-env] DESKTOP_API_URL must be set for packaged CI builds (e.g. https://dev.owlpostapp.com)',
  );
  process.exit(1);
}

// Use the env var if set, otherwise default to localhost for local `make desktop` / electron dev.
const apiUrl = DESKTOP_API_URL.trim() !== '' ? DESKTOP_API_URL.replace(/\/+$/, '') : DEFAULT_URL;

if (packagedCiBuild && isLocalApiUrl(apiUrl)) {
  console.error(
    `[inject-env] Refusing to inject local API URL ${JSON.stringify(apiUrl)} in packaged CI build`,
  );
  process.exit(1);
}

// Derive update URL from API URL + channel
const updateUrl = `${apiUrl}/api/desktop-updates/${DH_CHANNEL}`;

console.log('[inject-env] ========================================');
console.log('[inject-env] Injecting environment variables into compiled files...');
console.log('[inject-env] Packaged CI build:', packagedCiBuild);
console.log('[inject-env] Raw DESKTOP_API_URL:', JSON.stringify(process.env.DESKTOP_API_URL));
console.log('[inject-env] Raw DH_CHANNEL:', JSON.stringify(process.env.DH_CHANNEL));
console.log('[inject-env] Final API URL to inject:', apiUrl);
console.log('[inject-env] Final Update URL to inject:', updateUrl);
console.log('[inject-env] ========================================');

const compiledDir = path.join(__dirname, '../out');
console.log('[inject-env] Compiled output directory:', compiledDir);
console.log('[inject-env] Output exists?', fs.existsSync(compiledDir));

const files = ['main.js', 'preload.js', 'backendBase.js', 'node-request.js'];

let replacementCount = 0;

files.forEach((file) => {
  const filePath = path.join(compiledDir, file);

  if (!fs.existsSync(filePath)) {
    console.log(`[inject-env] ⚠️  ${file} not found at ${filePath}`);
    return;
  }

  let content = fs.readFileSync(filePath, 'utf8');
  const originalContent = content;

  const apiMatches = content.match(/process\.env\.DESKTOP_API_URL/g) || [];
  console.log(`[inject-env] ${file}: Found ${apiMatches.length} DESKTOP_API_URL occurrence(s)`);

  content = content.replace(/process\.env\.DESKTOP_API_URL/g, `"${apiUrl}"`);

  if (content !== originalContent) {
    fs.writeFileSync(filePath, content, 'utf8');
    const apiCount = (originalContent.match(/process\.env\.DESKTOP_API_URL/g) || []).length;
    console.log(`[inject-env] ✓ Updated ${file} (${apiCount} replacement${apiCount === 1 ? '' : 's'})`);
    replacementCount += apiCount;
  } else {
    console.log(`[inject-env] - No changes needed in ${file}`);
  }
});

// Also replace placeholder in package.json for electron-builder
const packageJsonPath = path.join(__dirname, '../package.json');
if (fs.existsSync(packageJsonPath)) {
  let packageJson = fs.readFileSync(packageJsonPath, 'utf8');
  const originalPackageJson = packageJson;

  packageJson = packageJson.replace(/\$\{DESKTOP_UPDATE_URL\}/g, updateUrl);

  if (packageJson !== originalPackageJson) {
    fs.writeFileSync(packageJsonPath, packageJson, 'utf8');
    console.log('[inject-env] ✓ Updated package.json with DESKTOP_UPDATE_URL');
  }
}

console.log('[inject-env] ========================================');
console.log(`[inject-env] Done! Total replacements: ${replacementCount}`);
console.log('[inject-env] ========================================');

if (replacementCount === 0) {
  console.error('[inject-env] ❌ ERROR: No replacements were made. This might indicate a problem.');
  console.error('[inject-env] Check that TypeScript compilation produced the expected output.');
  process.exit(1);
}

const verify = verifyDesktopApiInjection(apiUrl, compiledDir);
if (!verify.ok) {
  console.error(`[inject-env] ❌ Post-injection verification failed: ${verify.error}`);
  process.exit(1);
}
console.log(`[inject-env] ✓ Verified API URL in ${REQUIRED_FILES.join(', ')}`);
