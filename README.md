# Owlpost

[owlpostapp.com](https://owlpostapp.com/)

Owlpost is a local-first HTTP and gRPC client built for Protocol Buffers. No account is required: download the desktop app, register or open your `.proto` files, and start sending requests. Saved collections live on disk in `~/OwlPost`, and AI agents can list and run them through MCP.

Unary gRPC requests can also be committed as portable fixtures (beta) and checked with a standalone `owlpost` CLI. See [docs/fixtures-quickstart.md](docs/fixtures-quickstart.md).

![Owlpost, dark](frontend/public/assets/app-hero-dark.png)
![Owlpost, light](frontend/public/assets/app-hero.png)

The web app and the desktop app share one frontend. The desktop app works offline against a local sidecar. Signing in to the API (Auth0 + Postgres) is **optional** and is not needed to use or contribute to Owlpost.

Owlpost does not promise collections-in-Git yet. Local collections stay in `~/OwlPost`; File → Open (when shipped with the disk-workspace work) only tells a collection where `.proto` files already live on disk.

## What you need

- Go 1.26
- Node.js 20
- npm

`protoc` is not required for the app. The backend compiles `.proto` files itself.

## Desktop, without an account

This is the shortest path. It does not need Auth0, Postgres, or a signing certificate. Request data stays in `~/OwlPost`.

```bash
git clone https://github.com/praveenmenon/Owlpost.git
cd Owlpost
make install-frontend-deps
make install-desktop-deps
make desktop
```

The window opens against the frontend at http://localhost:3000. Electron starts the local sidecar.

The first launch writes a Sample Collection in `~/OwlPost`, with demo protobuf requests. Open **Create User (All Types)** and click **Send**. The response comes from the local demo endpoint. No account is involved.

To register your own `.proto`:

1. Click **New collection** and name it.
2. Click **Register** and choose the file. A missing import is named in the error; add that file the same way. `test_protos/fixtures/common.proto` in this repo is a safe file to try.
3. Open the collection, click **Add request**, set a URL, choose the request message, and click **Send**.

Collections, requests, and uploaded protos stay in `~/OwlPost`. Do not commit that directory.

To validate the example fixtures without the desktop app:

```bash
( cd backend && go run ./cmd/owlpost validate ../examples/orders/fixtures )
```

Release archives are `owlpost-cli_<version>_<os>_<arch>` (`.tar.gz`, or `.zip` on Windows) on the desktop GitHub release, or `go install github.com/praveenmenon/Owlpost/backend/cmd/owlpost@main`.

To produce an unsigned installer instead of a dev window:

```bash
make build-sidecar
cd frontend && npm ci && npm run build
cd ../desktop && npm ci && npm run build && npm run package:unsigned
```

`package:unsigned` skips Apple notarization and Windows signing.

## API, in memory

The API can run with no database. Collections and registries stay in process memory and disappear when the process stops. Auth0 is still required, because the API validates sessions.

```bash
cp backend/etc/config/config.dev.env.template backend/etc/config/config.dev.env
```

Set `AUTH0_DOMAIN`, `AUTH0_CLIENT_ID`, `AUTH0_CLIENT_SECRET`, and `SESSION_SECRET`. Leave `DATABASE_URL`, `DB_DSN`, and `REDIS_URL` empty. Empty `REDIS_URL` keeps rate limits in memory.

```bash
make install-deps
make backend
```

The API listens on http://localhost:8080. In another terminal:

```bash
make install-frontend-deps
make frontend
```

The frontend listens on http://localhost:3000. The dev server proxies `/api`, `/login`, `/logout`, `/me`, and `/callback` to http://localhost:8080. Set `VITE_API_BASE` only if the API is somewhere else.

Auth0 application settings for this setup:

- Callback URL: `http://localhost:8080/callback`
- Logout URL: `http://localhost:3000`
- Allowed web origins and CORS origins: `http://localhost:3000` and `http://localhost:8080`

## API, with Postgres

`docker compose up -d db` starts Postgres with user `datahopper`, password `datahopper`, and database `datahopper`. Point `DATABASE_URL` at it:

```bash
export DATABASE_URL=postgres://datahopper:datahopper@localhost:5432/datahopper?sslmode=disable
```

Put the same value in `backend/etc/config/config.dev.env` if you want `make desktop` to migrate and start the API for sign-in. The API applies migrations on startup when a database URL is set.

## Checks

```bash
make check   # go vet, frontend typecheck and lint, desktop typecheck
make test    # backend, frontend, and desktop tests
```

## Layout

- `frontend/` — React app
- `desktop/` — Electron shell and local sidecar launcher
- `backend/cmd/api` — HTTP API
- `backend/cmd/sidecar` — loopback API used by the desktop guest mode
- `backend/cmd/owlpost` — standalone `owlpost validate` / `owlpost run` CLI
- `backend/internal/httpapi` — HTTP handlers
- `backend/internal/service` and domain packages — business logic
- `backend/internal/repository` and domain repositories — SQL

Handlers parse the request and call a service. Services do not embed SQL. Repositories run the queries.

## Contributing

Pull requests use the `dev` branch. See [CONTRIBUTING.md](CONTRIBUTING.md). Security reports go through [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE). Copyright (c) 2024-2026 Owlpost.
