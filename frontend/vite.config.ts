import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { readFileSync } from 'fs'
import { resolve } from 'path'

// Read version from package.json (unless APP_VERSION override provided)
// For desktop builds, use desktop/package.json version, otherwise use frontend/package.json
const isDesktopBuild = process.env.BUILD_TARGET === 'desktop'
const packageJsonPath = isDesktopBuild 
  ? resolve(__dirname, '../desktop/package.json')
  : resolve(__dirname, 'package.json')
const packageJson = JSON.parse(readFileSync(packageJsonPath, 'utf-8'))
// Allow CI to inject a precise version via APP_VERSION to avoid ordering issues
const baseVersion = process.env.APP_VERSION || packageJson.version

// Compute version string with environment suffix
const deployEnv = process.env.VITE_DEPLOY_ENV || 'dev'
let appVersion = baseVersion
// Only append suffix if APP_VERSION wasn't explicitly provided
if (!process.env.APP_VERSION) {
  if (deployEnv === 'dev') {
    appVersion = `${baseVersion}-dev`
  } else if (deployEnv === 'test') {
    appVersion = `${baseVersion}-test`
  }
}
// prod gets no suffix, just the version

// https://vitejs.dev/config/
// Use relative base for Electron (file://) so assets resolve as ./assets/**
export default defineConfig(() => ({
  plugins: [react()],
  base: process.env.BUILD_TARGET === 'desktop' ? './' : '/',
  server: {
    port: 3000,
    proxy: {
      '/api': { target: 'http://localhost:8080', changeOrigin: true },
      '/login': { target: 'http://localhost:8080', changeOrigin: true },
      '/logout': { target: 'http://localhost:8080', changeOrigin: true },
      '/me': { target: 'http://localhost:8080', changeOrigin: true },
      '/callback': { target: 'http://localhost:8080', changeOrigin: true },
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: true,
  },
  define: {
    // Replace GA4 measurement ID placeholder in HTML during build
    __GA4_MEASUREMENT_ID__: JSON.stringify(process.env.VITE_GA4_MEASUREMENT_ID || ''),
    // Inject app version with environment suffix
    'import.meta.env.VITE_APP_VERSION': JSON.stringify(appVersion),
    // Inject canonical web app URL (from GitHub env APP_URL)
    'import.meta.env.VITE_APP_URL': JSON.stringify(process.env.APP_URL || process.env.VITE_APP_URL || ''),
  },
}))