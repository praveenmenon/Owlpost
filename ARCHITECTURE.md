# Architecture

Owlpost has two ways to run the same frontend. The desktop guest path is the
default and needs no account, Auth0, or Postgres. The signed-in path is
optional.

## Desktop guest (local)

```
frontend (React)
  → window.dh IPC (desktop/src/preload.ts)
  → Electron main (desktop/src/main.ts)
  → ~/OwlPost on disk (desktop/src/local-workspace*.ts)
  → local sidecar (backend/cmd/sidecar, loopback HTTP)
  → registry / runner (backend/internal/registry, backend/internal/runner)
```

- Guest collections and protos are files under `~/OwlPost`. Today that is the
  v1 layout (`collections/*.json`, version `1`, plus `collections/{id}/protos/`
  and `protos/global/`). The disk-workspace work adds a v2 folder layout under
  `~/OwlPost/.owlpost/`; see `docs/collection-format-v2.md`.
- The sidecar is a loopback-only Go process. It compiles `.proto` files
  (no `protoc` needed) and executes HTTP/gRPC requests.
- Secrets never go into collection files. They stay in the desktop secret
  store under Electron `userData`.

## Signed-in (cloud, optional)

```
frontend (React)
  → /api (backend/cmd/api, Gin)
  → services (backend/internal/service and domain packages)
  → repositories (backend/internal/repository and domain repositories)
  → Postgres
```

- Handlers in `backend/internal/httpapi` parse requests and call services.
  Services hold business logic and never embed SQL. Repositories run SQL.
- Auth0 validates sessions. This path is only needed for the hosted API.

## MCP

```
AI client (Cursor, Claude, …)
  → sidecar --mcp-stdio (backend/internal/mcp)
  → ~/OwlPost on disk only (backend/internal/localworkspace)
```

MCP exposes `owlpost_list_collections`, `owlpost_list_requests`,
`owlpost_run_saved_request`, and `owlpost_run_collection`. It reads the same
disk tree as the desktop guest path. It never reads Postgres and never
receives filesystem paths in tool output (names only).

## Packages

| Area | Where |
| --- | --- |
| HTTP handlers / routing | `backend/internal/httpapi` |
| Business logic | `backend/internal/service`, domain packages |
| SQL | `backend/internal/repository`, domain repositories |
| Proto registry / compile | `backend/internal/registry` |
| Request execution | `backend/internal/runner` |
| Local disk workspace (Go reader) | `backend/internal/localworkspace` |
| MCP tools | `backend/internal/mcp` |
| Desktop workspace (TS writer) | `desktop/src/local-workspace*.ts` |
| Guest vs cloud frontend switch | `frontend/src/lib/workspaceBackend.guest.ts`, `workspaceBackend.cloud.ts` |
| MCP setup snippets | `desktop/src/mcp-config.ts` |

## Deployment

Deploys are owned by the separate private `owlpost-ops` repository
(Firebase hosting + Cloud Run). This repo does not deploy itself; it only
triggers that pipeline. Do not add deploy logic here.

## Naming that must not change casually

`DH_*` environment variables and the `datahopper://` URL scheme are load-
bearing for installed apps and deploys. Renaming them is a separate,
coordinated change.
