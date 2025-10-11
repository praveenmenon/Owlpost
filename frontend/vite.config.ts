import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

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
  },
}))