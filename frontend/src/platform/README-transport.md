# Transport Adapter (web + desktop)

- `send(req)`: returns `{ status, headers, body }` for low-level control.
- `crossFetch(input, init)`: mimics `fetch()` (`.status`, `.ok`, `.headers`, `.text()`, `.json()`).

## How to adopt (later step)
- Replace `fetch(url, opts)` with `crossFetch(url, opts)` in modules that need to hit `localhost` on desktop.
- Leave web-only calls as-is until you migrate them.

## Notes
- On web, CORS applies (browser rules).
- On desktop, calls flow via `window.dh.request()` (no CORS; can call `http://localhost:*`).

