# Contributing

Pull requests target `dev`. That is the default branch. `main` is the production line and is updated from `dev`.

## Setup

Follow the README for a desktop-only checkout or an in-memory API. Do not commit `backend/etc/config/config.dev.env`, tokens, or signing certificates.

## Before you open a pull request

```bash
make check
```

Run `make test` when you change behavior covered by tests. `make check` is typecheck and vet. It does not run the test suite.

## Where code goes

HTTP handlers live in `backend/internal/httpapi`. They bind the request, call a service, and choose the status code. Business rules live in a service. SQL lives in a repository. Pass `context.Context` as the first argument of exported functions that do I/O. Return errors with `fmt.Errorf` and `%w`. Do not add global database pools or loggers.

The frontend is in `frontend/src`. The desktop shell is in `desktop/src`. Shared guest-mode behavior goes through the sidecar in `backend/cmd/sidecar`, not a second copy of the API.

## Pull request

Describe why the change exists and how you tested it. Keep the change focused. A drive-by rename of `DH_*` environment variables or the `datahopper://` URL scheme is a separate change, because installed apps and deploys depend on those names.
