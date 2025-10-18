#!/usr/bin/env node

/**
 * Inject environment variables into compiled JavaScript files.
 * This script replaces process.env.DESKTOP_API_URL with the actual string value
 * at build time, so the packaged app doesn't need to read config files at runtime.
 */

const fs = require('fs');
const path = require('path');

const DESKTOP_API_URL = process.env.DESKTOP_API_URL || '';
const DEFAULT_URL = 'http://localhost:8080';

// Use the env var if set, otherwise default to localhost for dev
const apiUrl = DESKTOP_API_URL.trim() !== '' ? DESKTOP_API_URL.replace(/\/+$/, '') : DEFAULT_URL;

console.log('[inject-env] ========================================');
console.log('[inject-env] Injecting DESKTOP_API_URL into compiled files...');
console.log('[inject-env] Raw env var:', JSON.stringify(process.env.DESKTOP_API_URL));
console.log('[inject-env] After trim:', JSON.stringify(DESKTOP_API_URL.trim()));
console.log('[inject-env] Final API URL to inject:', apiUrl);
console.log('[inject-env] ========================================');

const distDir = path.join(__dirname, '../dist');
console.log('[inject-env] Dist directory:', distDir);
console.log('[inject-env] Dist exists?', fs.existsSync(distDir));

const files = ['main.js', 'preload.js', 'backendBase.js', 'node-request.js'];

let replacementCount = 0;

files.forEach(file => {
  const filePath = path.join(distDir, file);
  
  if (!fs.existsSync(filePath)) {
    console.log(`[inject-env] ⚠️  ${file} not found at ${filePath}`);
    return;
  }
  
  let content = fs.readFileSync(filePath, 'utf8');
  const originalContent = content;
  
  // Show a snippet before replacement
  const processEnvMatches = content.match(/process\.env\.DESKTOP_API_URL/g) || [];
  console.log(`[inject-env] ${file}: Found ${processEnvMatches.length} occurrence(s) of process.env.DESKTOP_API_URL`);
  
  // Replace all occurrences of process.env.DESKTOP_API_URL with the literal string
  content = content.replace(
    /process\.env\.DESKTOP_API_URL/g,
    `"${apiUrl}"`
  );
  
  if (content !== originalContent) {
    fs.writeFileSync(filePath, content, 'utf8');
    const matches = (originalContent.match(/process\.env\.DESKTOP_API_URL/g) || []).length;
    console.log(`[inject-env] ✓ Updated ${file} (${matches} replacement${matches === 1 ? '' : 's'})`);
    
    // Show a snippet after replacement to verify
    const apiUrlIndex = content.indexOf(apiUrl);
    if (apiUrlIndex !== -1) {
      const snippet = content.substring(Math.max(0, apiUrlIndex - 50), Math.min(content.length, apiUrlIndex + apiUrl.length + 50));
      console.log(`[inject-env]   Snippet: ...${snippet}...`);
    }
    
    replacementCount += matches;
  } else {
    console.log(`[inject-env] - No changes needed in ${file}`);
  }
});

console.log('[inject-env] ========================================');
console.log(`[inject-env] Done! Total replacements: ${replacementCount}`);
console.log('[inject-env] ========================================');

if (replacementCount === 0) {
  console.error('[inject-env] ❌ ERROR: No replacements were made. This might indicate a problem.');
  console.error('[inject-env] Check that TypeScript compilation produced the expected output.');
  process.exit(1);
}

