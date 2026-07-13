# Owlpost Desktop (Electron)

## Dev (with an already running web dev server)
1) Start web dev server in `frontend/` (Vite) on port 5173.
2) In `desktop/`: `npm install`
3) Run: `npm run dev`  (loads http://localhost:5173 inside Electron)

## Dev (auto-start web + Electron)
- In `desktop/`: `npm install`
- Run: `npm run dev:with-web`  
  (Uses `concurrently` to run `../frontend` dev and Electron together)

## Production build (desktop shell):
- Build the web: run `npm --prefix ../frontend run build` (creates `../frontend/dist`)
- In `desktop/`: `npm run build` (compiles main/preload to `desktop/dist`)
- Package installers: `npm run package` (artefacts depend on OS)

## See also

- Auto-update sleep/wake retry policy: [`src/UPDATE_RETRY.md`](src/UPDATE_RETRY.md) (keep updated when related bugs land)

