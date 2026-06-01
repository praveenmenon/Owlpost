/** @type {import('tailwindcss').Config} */
module.exports = {
  darkMode: 'class',
  content: [
    "./src/**/*.{js,jsx,ts,tsx}",
    "./public/index.html"
  ],
  theme: {
    extend: {
      spacing: {
        panel: 'var(--space-md)',     // 12px
        stack: 'var(--space-md)',     // 12px
        row: 'var(--space-sm)',       // 8px
        grid: 'var(--space-md)',      // 12px
        'tab-gap': 'var(--space-lg)', // 16px
      },
      colors: {
        // Semantic color tokens - all using rgb(var(--token) / <alpha-value>) pattern
        bg: 'rgb(var(--bg) / <alpha-value>)',
        card: 'rgb(var(--card) / <alpha-value>)',
        popover: 'rgb(var(--popover) / <alpha-value>)',
        border: 'rgb(var(--border) / <alpha-value>)',
        ring: 'rgb(var(--ring) / <alpha-value>)',
        fg: 'rgb(var(--fg) / <alpha-value>)',
        muted: 'rgb(var(--muted) / <alpha-value>)',
        accent: 'rgb(var(--accent) / <alpha-value>)',
        'accent-contrast': 'rgb(var(--accent-contrast) / <alpha-value>)',
        success: 'rgb(var(--success) / <alpha-value>)',
        'success-fg': 'rgb(var(--success-fg) / <alpha-value>)',
        warning: 'rgb(var(--warning) / <alpha-value>)',
        'warning-fg': 'rgb(var(--warning-fg) / <alpha-value>)',
        danger: 'rgb(var(--danger) / <alpha-value>)',
        'danger-fg': 'rgb(var(--danger-fg) / <alpha-value>)',
        info: 'rgb(var(--info) / <alpha-value>)',
        'info-fg': 'rgb(var(--info-fg) / <alpha-value>)',
        grpc: 'rgb(var(--grpc) / <alpha-value>)',
        'grpc-fg': 'rgb(var(--grpc-fg) / <alpha-value>)',
        'grpc-unary': 'rgb(var(--grpc-unary) / <alpha-value>)',
        'grpc-unary-fg': 'rgb(var(--grpc-unary-fg) / <alpha-value>)',
        'grpc-server-stream': 'rgb(var(--grpc-server-stream) / <alpha-value>)',
        'grpc-server-stream-fg': 'rgb(var(--grpc-server-stream-fg) / <alpha-value>)',
        'grpc-client-stream': 'rgb(var(--grpc-client-stream) / <alpha-value>)',
        'grpc-client-stream-fg': 'rgb(var(--grpc-client-stream-fg) / <alpha-value>)',
        'grpc-bidi': 'rgb(var(--grpc-bidi) / <alpha-value>)',
        'grpc-bidi-fg': 'rgb(var(--grpc-bidi-fg) / <alpha-value>)',
        'canny-embed-bg': 'rgb(var(--canny-embed-bg) / <alpha-value>)',
        
        // JSON Skin editor tokens (derived from semantic tokens in index.css)
        'json-key': 'rgb(var(--json-key) / <alpha-value>)',
        'json-string': 'rgb(var(--json-string) / <alpha-value>)',
        'json-number': 'rgb(var(--json-number) / <alpha-value>)',
        'json-oneof': 'rgb(var(--json-oneof) / <alpha-value>)',
        'json-oneof-bg': 'rgb(var(--json-oneof-bg) / <alpha-value>)',
        'json-oneof-bg-from': 'rgb(var(--json-oneof-bg-from) / <alpha-value>)',
        'json-oneof-bg-to': 'rgb(var(--json-oneof-bg-to) / <alpha-value>)',
        'json-struct': 'rgb(var(--json-struct) / <alpha-value>)',
        'json-brace': 'rgb(var(--json-brace) / <alpha-value>)',
        'json-subtle': 'rgb(var(--json-subtle) / <alpha-value>)',
        'json-filled-bg': 'rgb(var(--json-filled-bg) / <alpha-value>)',
        'json-filled-border': 'rgb(var(--json-filled-border) / <alpha-value>)',
        'json-input-bg': 'rgb(var(--json-input-bg) / <alpha-value>)',
        'json-input-bg-focus': 'rgb(var(--json-input-bg-focus) / <alpha-value>)',
        'json-input-border': 'rgb(var(--json-input-border) / <alpha-value>)',
        'json-row-hover': 'rgb(var(--json-row-hover) / <alpha-value>)',
        
        // Minimap color tokens
        'minimap-string': 'rgb(var(--minimap-string) / <alpha-value>)',
        'minimap-number': 'rgb(var(--minimap-number) / <alpha-value>)',
        'minimap-bool': 'rgb(var(--minimap-bool) / <alpha-value>)',
        'minimap-enum': 'rgb(var(--minimap-enum) / <alpha-value>)',
        'minimap-deprecated': 'rgb(var(--minimap-deprecated) / <alpha-value>)',
        'minimap-empty': 'rgb(var(--minimap-empty) / <alpha-value>)',
        'minimap-structural': 'rgb(var(--minimap-structural) / <alpha-value>)',
        
        // Response Viewer Syntax Colors
        'response-key': 'rgb(var(--response-key) / <alpha-value>)',
        'response-string': 'rgb(var(--response-string) / <alpha-value>)',
        'response-number': 'rgb(var(--response-number) / <alpha-value>)',
        'response-boolean': 'rgb(var(--response-boolean) / <alpha-value>)',
        'response-null': 'rgb(var(--response-null) / <alpha-value>)',
        'response-punctuation': 'rgb(var(--response-punctuation) / <alpha-value>)',
        
        // Legacy modal tokens for backward compatibility
        modal: {
          bg: 'rgb(var(--modal-bg) / <alpha-value>)',
          border: 'rgb(var(--modal-border) / <alpha-value>)',
          text: 'rgb(var(--modal-text) / <alpha-value>)',
          'text-muted': 'rgb(var(--modal-text-muted) / <alpha-value>)',
          'card-bg': 'rgb(var(--modal-card-bg) / <alpha-value>)',
          'card-border': 'rgb(var(--modal-card-border) / <alpha-value>)',
          'card-selected': 'rgb(var(--modal-card-selected) / <alpha-value>)',
          accent: 'rgb(var(--modal-accent) / <alpha-value>)',
          'accent-hover': 'rgb(var(--modal-accent-hover) / <alpha-value>)',
          'accent-subtle': 'rgb(var(--modal-accent-subtle) / <alpha-value>)',
          success: 'rgb(var(--modal-success) / <alpha-value>)',
          'success-bg': 'rgb(var(--modal-success-bg) / <alpha-value>)',
          'success-text': 'rgb(var(--modal-success-text) / <alpha-value>)',
          backdrop: 'rgb(var(--modal-backdrop) / <alpha-value>)',
          'backdrop-blur': 'rgb(var(--modal-backdrop-blur) / <alpha-value>)',
          ring: 'rgb(var(--modal-ring) / <alpha-value>)',
          shadow: 'rgb(var(--modal-shadow) / <alpha-value>)',
          danger: 'rgb(var(--modal-danger) / <alpha-value>)',
          'danger-bg': 'rgb(var(--modal-danger-bg) / <alpha-value>)',
          'danger-text': 'rgb(var(--modal-danger-text) / <alpha-value>)',
          warning: 'rgb(var(--modal-warning) / <alpha-value>)',
          'warning-bg': 'rgb(var(--modal-warning-bg) / <alpha-value>)',
          'warning-text': 'rgb(var(--modal-warning-text) / <alpha-value>)',
        }
      },
      fontFamily: {
        mono: ['SF Mono', 'Monaco', 'Inconsolata', 'Roboto Mono', 'monospace'],
      }
    },
  },
  plugins: [],
}
