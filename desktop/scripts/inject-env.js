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

console.log('[inject-env] Injecting DESKTOP_API_URL into compiled files...');
console.log('[inject-env] API URL:', apiUrl);

const distDir = path.join(__dirname, '../dist');
const files = ['main.js', 'preload.js', 'backendBase.js', 'node-request.js'];

let replacementCount = 0;

files.forEach(file => {
  const filePath = path.join(distDir, file);
  
  if (!fs.existsSync(filePath)) {
    console.log(`[inject-env] Skipping ${file} (not found)`);
    return;
  }
  
  let content = fs.readFileSync(filePath, 'utf8');
  const originalContent = content;
  
  // Replace all occurrences of process.env.DESKTOP_API_URL with the literal string
  // We need to handle different patterns that might appear in compiled JS:
  // - process.env.DESKTOP_API_URL
  // - (process.env.DESKTOP_API_URL || "")
  // - (process.env.DESKTOP_API_URL || '')
  
  content = content.replace(
    /process\.env\.DESKTOP_API_URL/g,
    `"${apiUrl}"`
  );
  
  if (content !== originalContent) {
    fs.writeFileSync(filePath, content, 'utf8');
    const matches = (originalContent.match(/process\.env\.DESKTOP_API_URL/g) || []).length;
    console.log(`[inject-env] ✓ Updated ${file} (${matches} replacement${matches === 1 ? '' : 's'})`);
    replacementCount += matches;
  } else {
    console.log(`[inject-env] - No changes needed in ${file}`);
  }
});

console.log(`[inject-env] Done! Total replacements: ${replacementCount}`);

if (replacementCount === 0) {
  console.warn('[inject-env] WARNING: No replacements were made. This might indicate a problem.');
  process.exit(1);
}

