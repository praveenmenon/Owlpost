import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { readFileSync } from 'fs'
import { resolve } from 'path'

// Read version from package.json
// For desktop builds, use desktop/package.json version, otherwise use frontend/package.json
const isDesktopBuild = process.env.BUILD_TARGET === 'desktop'
const packageJsonPath = isDesktopBuild 
  ? resolve(__dirname, '../desktop/package.json')
  : resolve(__dirname, 'package.json')
const packageJson = JSON.parse(readFileSync(packageJsonPath, 'utf-8'))
const version = packageJson.version

// Compute version string with environment suffix
const deployEnv = process.env.VITE_DEPLOY_ENV || 'dev'
let appVersion = version
if (deployEnv === 'dev') {
  appVersion = `${version}-dev`
} else if (deployEnv === 'test') {
  appVersion = `${version}-test`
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
  },
}))