# Portable gRPC fixtures (beta)

This format is **beta**. Unary gRPC only. Payloads are plain Protobuf JSON.
`owlpost validate` checks that they decode. It does not detect renumbered fields
or changed RPC behavior.

A committed fixture cannot choose where it is sent. The operator pins the
target with `--target`, `OWLPOST_TARGET`, or a `target` key in an env file
named with `--env-file`. Fixtures that run with secrets must be trusted like
code.

## Install

Download `owlpost-cli_<version>_<os>_<arch>` from the [GitHub Releases](https://github.com/praveenmenon/Owlpost/releases)
attached to a desktop release (`.tar.gz`, or `.zip` on Windows), and verify the
checksum file. Or:

```bash
go install github.com/praveenmenon/Owlpost/backend/cmd/owlpost@main
```

## Layout

```
examples/orders/
  proto/orders/v1/orders.proto
  fixtures/
    owlpost.yaml
    create-order.json
    get-missing.json
    staging.env.yml
```

```yaml
version: 1
protoPaths:
  - ../proto
metadata:
  authorization: "Bearer {{API_TOKEN}}"
fixtures:
  - payload: create-order.json
    rpc: orders.v1.OrderService/CreateOrder
  - payload: get-missing.json
    rpc: orders.v1.OrderService/GetOrder
    expect: NOT_FOUND
```

- Payloads are standard protojson with no wrapper. They work in grpcurl and
  `protojson.Unmarshal`. The exception is a payload that contains `{{VAR}}`,
  which needs substitution first.
- The payload path identifies the fixture. `metadata` applies to the whole
  directory. `expect` is optional and defaults to `OK`.
- Paths are relative with forward slashes.

Hand-written manifests and payloads work without opening the desktop app.

## Commands

```bash
owlpost validate ./examples/orders/fixtures
owlpost run ./examples/orders/fixtures --env-file ./examples/orders/fixtures/staging.env.yml
owlpost run ./examples/orders/fixtures/create-order.json --target https://orders.example.com:443
```

Flags: `--target`, `--env-file`, `--var NAME=VALUE`, `--timeout` (default 30s),
`--cacert`, `--output text|json`, `--show-response`, `--allow-plaintext`, and
`--allow-partial` (validate only).

- Target: `--target`, else `OWLPOST_TARGET`, else `target` in the env file.
  An env file never overrides a target pinned by the job.
- Env files reuse the EnvironmentFile shape and a `.local.yml` companion, and
  are read only when named with `--env-file`. `target` is a CLI-only key.
- Variable precedence, lowest to highest: env file, `.local.yml`,
  `OWLPOST_VAR_<NAME>`, `--var`. Unprefixed process variables are ignored.
- `https://` uses TLS. `http://` is plaintext. `--cacert` adds a CA. There is
  no option to skip certificate checks.
- Auth metadata over plaintext to a non-loopback host requires `--allow-plaintext`.
- Response bodies and server status messages print only with `--show-response`.
- Exit codes: `0` success, `1` unexpected RPC status or call failure, `2`
  invalid input/config/payload, `130` interrupted.

`validate` succeeds with networking disabled. Unresolved metadata variables do
not fail validate, so a pull request check needs no secrets. Unresolved payload
variables fail unless `validate --allow-partial` is set. `run` has no partial
flag and prepares every fixture before sending anything.

## CI

Validate on pull requests without secrets. Authenticated `run` only from a
trusted branch in a protected environment, with the target pinned by `--target`
or `OWLPOST_TARGET` and secrets supplied as `OWLPOST_VAR_*`.

This repository's workflow is [`.github/workflows/fixtures.yml`](../.github/workflows/fixtures.yml).
A copy-paste example for other repos, including the protected `run` job, is
[`examples/github-workflows/owlpost-fixtures.yml`](../examples/github-workflows/owlpost-fixtures.yml).
