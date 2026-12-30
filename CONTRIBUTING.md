# Contributing

Pull requests target `dev`. That is the default branch. `main` is the production line and is updated from `dev`.

## You do not need an account to contribute

The desktop guest path is enough for almost all work. It needs no Auth0,
Postgres, Firebase, or signing certificate:

```bash
make install-frontend-deps
make install-desktop-deps
make desktop
```

Guest data lives in `~/OwlPost`. Do not commit
`backend/etc/config/config.dev.env`, tokens, or signing certificates.
Never commit anything from `~/OwlPost` (including `*.local.yml` secret files),
and never paste its contents into issues or PRs without redacting header and
variable values. Tests and fixtures must use only fake values
(`example.com`, placeholder keys) — no real tokens, internal hostnames, or
personal filesystem paths.

## Setup

Follow the [guest walkthrough](README.md#desktop-without-an-account): clone, `make desktop`, register a `.proto`, and send a request. That path needs no Auth0 or Postgres. The in-memory API section of the README is only for signed-in work.

## Before you open a pull request

```bash
make check
```

Run `make test` when you change behavior covered by tests. `make check` is typecheck and vet. It does not run the test suite.

## Where code goes

HTTP handlers live in `backend/internal/httpapi`. They bind the request, call a service, and choose the status code. Business rules live in a service. SQL lives in a repository. Pass `context.Context` as the first argument of exported functions that do I/O. Return errors with `fmt.Errorf` and `%w`. Do not add global database pools or loggers.

The frontend is in `frontend/src`. The desktop shell is in `desktop/src`. Shared guest-mode behavior goes through the sidecar in `backend/cmd/sidecar`, not a second copy of the API.

See [ARCHITECTURE.md](ARCHITECTURE.md) for the full picture.

## Package map

| Package / file | What it does |
| --- | --- |
| `backend/internal/registry` | Compiles `.proto` files and resolves imports (no `protoc`) |
| `backend/internal/runner` | Executes HTTP and gRPC requests |
| `backend/internal/fixture` | Fixture manifest, variable resolution, and strict payload prepare |
| `backend/internal/cli` | `owlpost validate` and `owlpost run` |
| `backend/cmd/owlpost` | Standalone CLI entry |
| `backend/internal/localworkspace` | Go reader for `~/OwlPost` collections, protos, env files, and MCP variable resolution |
| `backend/internal/mcp` | MCP tools: `owlpost_list_collections`, `owlpost_list_requests`, `owlpost_run_saved_request`, `owlpost_run_collection` |
| `backend/internal/httpapi` | HTTP handlers for the signed-in `/api` |
| `frontend/src/lib/workspaceBackend.ts` | Frontend switch between guest and cloud backends |
| `frontend/src/lib/workspaceBackend.guest.ts` | Guest backend: collections/envs on local disk via desktop IPC |
| `frontend/src/lib/workspaceBackend.cloud.ts` | Cloud backend: collections/envs via `/api` + Postgres |
| `desktop/src/local-workspace.ts`, `local-workspace-core.ts` | Desktop writer for `~/OwlPost` (collections, protos, migration) |
| `desktop/src/mcp-config.ts` | MCP setup snippets shown in Settings (sets `OWLPOST_HOME` when home is not the default) |
| `desktop/src/owl-post-home.ts` | Default local home: `~/OwlPost` |

## Labels and first issues

Issues are labelled with `good first issue` for starter work and
`area/registry`, `area/mcp`, `area/editor`, `area/docs` for the part of the
codebase they touch. New contributors: start with `good first issue`.

Maintainers aim to give a first response to new issues and pull requests
within two weekdays. If you have not heard back after that, a polite ping on
the issue is welcome.

## Pull request

Describe why the change exists and how you tested it. Keep the change focused. A drive-by rename of `DH_*` environment variables or the `datahopper://` URL scheme is a separate change, because installed apps and deploys depend on those names.
