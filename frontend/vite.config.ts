import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => {
  // Load env file based on `mode` in the current working directory.
  const env = loadEnv(mode, '.', '')
  
  return {
    plugins: [react()],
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
      // Ensure environment variables are available at build time
      'import.meta.env.VITE_API_BASE': JSON.stringify(env.VITE_API_BASE),
      'import.meta.env.VITE_API_URL': JSON.stringify(env.VITE_API_URL),
    }
  }
})