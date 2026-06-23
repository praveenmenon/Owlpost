#!/usr/bin/env node

/**
 * Verify DESKTOP_API_URL was baked into compiled desktop output.
 * Used at the end of inject-env.js (fail fast) and optionally from CI.
 */

const fs = require('fs');
const path = require('path');

const REQUIRED_FILES = ['main.js', 'preload.js', 'backendBase.js'];

function verifyDesktopApiInjection(apiUrl, compiledDir = path.join(__dirname, '../out')) {
  const expected = String(apiUrl || '').trim().replace(/\/+$/, '');
  if (!expected) {
    return { ok: false, error: 'API URL is empty' };
  }

  const missing = [];
  for (const file of REQUIRED_FILES) {
    const filePath = path.join(compiledDir, file);
    if (!fs.existsSync(filePath)) {
      missing.push(`${file} (file not found)`);
      continue;
    }
    const content = fs.readFileSync(filePath, 'utf8');
    if (!content.includes(expected)) {
      missing.push(file);
    }
  }

  if (missing.length > 0) {
    return {
      ok: false,
      error: `API URL ${JSON.stringify(expected)} missing from: ${missing.join(', ')}`,
    };
  }

  return { ok: true, apiUrl: expected };
}

function isLocalApiUrl(url) {
  const u = String(url || '').trim();
  return u === 'http://localhost:8080' || /localhost|127\.0\.0\.1/i.test(u);
}

function isPackagedCiBuild() {
  if (process.env.DESKTOP_REQUIRE_CLOUD_API === '1') return true;
  if (process.env.GITHUB_ACTIONS === 'true') return true;
  const ci = process.env.CI;
  return ci === 'true' || ci === '1';
}

if (require.main === module) {
  const apiUrl = (process.env.DESKTOP_API_URL || '').trim().replace(/\/+$/, '');
  if (!apiUrl) {
    console.error('[verify-api] DESKTOP_API_URL is not set');
    process.exit(1);
  }
  const result = verifyDesktopApiInjection(apiUrl);
  if (!result.ok) {
    console.error(`[verify-api] ${result.error}`);
    process.exit(1);
  }
  console.log(`[verify-api] OK — ${REQUIRED_FILES.join(', ')} contain ${result.apiUrl}`);
}

module.exports = {
  verifyDesktopApiInjection,
  isLocalApiUrl,
  isPackagedCiBuild,
  REQUIRED_FILES,
};
