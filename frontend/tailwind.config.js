/** @type {import('tailwindcss').Config} */
module.exports = {
  darkMode: 'class',
  content: [
    "./src/**/*.{js,jsx,ts,tsx}",
    "./public/index.html"
  ],
  theme: {
    extend: {
      colors: {
        primary: {
          50: 'var(--color-primary-50)',
          100: 'var(--color-primary-100)',
          200: 'var(--color-primary-200)',
          300: 'var(--color-primary-300)',
          400: 'var(--color-primary-400)',
          500: 'var(--color-primary-500)',
          600: 'var(--color-primary-600)',
          700: 'var(--color-primary-700)',
          800: 'var(--color-primary-800)',
          900: 'var(--color-primary-900)',
        },
        modal: {
          bg: 'var(--modal-bg)',
          border: 'var(--modal-border)',
          text: 'var(--modal-text)',
          'text-muted': 'var(--modal-text-muted)',
          'card-bg': 'var(--modal-card-bg)',
          'card-border': 'var(--modal-card-border)',
          'card-selected': 'var(--modal-card-selected)',
          accent: 'var(--modal-accent)',
          'accent-hover': 'var(--modal-accent-hover)',
          success: 'var(--modal-success)',
          'success-bg': 'var(--modal-success-bg)',
          'success-text': 'var(--modal-success-text)',
          backdrop: 'var(--modal-backdrop)',
          ring: 'var(--modal-ring)',
          shadow: 'var(--modal-shadow)',
          danger: 'var(--modal-danger)',
          'danger-bg': 'var(--modal-danger-bg)',
          'danger-text': 'var(--modal-danger-text)',
          warning: 'var(--modal-warning)',
          'warning-bg': 'var(--modal-warning-bg)',
          'warning-text': 'var(--modal-warning-text)',
        }
      },
      fontFamily: {
        mono: ['SF Mono', 'Monaco', 'Inconsolata', 'Roboto Mono', 'monospace'],
      }
    },
  },
  plugins: [],
}
