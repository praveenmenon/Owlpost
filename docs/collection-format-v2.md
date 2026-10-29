# Collection format v2 (local disk workspace)

This is the on-disk format for guest (local) Owlpost data. Signed-in users
keep using `/api` + Postgres; this format never replaces that.

## Where files live

All local files live under `~/OwlPost` (`$HOME/OwlPost`, or `OWLPOST_HOME`
when set). Nothing Owlpost-owned is written into a Git project.

```
~/OwlPost/
  .owlpost/
    collections/{slug}/
      owlpost.yml            # collection metadata (see below)
      requests/{name}.yml    # one file per saved request
      protos/**/*.proto      # uploaded proto copies for this collection only
    environments/{name}.yml        # public env values + secret key names
    environments/{name}.local.yml  # secret values only; never shared
    .gitignore                     # ignores *.local.yml
    protos/global/**/*.proto       # workspace-global uploaded protos
  collections/*.json               # legacy v1 blobs (read until migrated)
  collections/{id}/protos/         # legacy v1 uploaded protos
  protos/global/                   # legacy global protos (still read)
```

`{slug}` is derived from the collection name (lowercase, non-alphanumerics
become `-`, collapsed and trimmed). The stable collection `id` is stored
inside `owlpost.yml`; renaming a collection does not rename its requests.

## owlpost.yml

```yaml
id: "9f1c…"          # stable UUID (or "sample")
name: "Billing API"
description: ""
isSample: false
protoRoots:            # folders compiled in place; no copies are made
  - "/path/to/company-protos"   # example only; real values are machine-local absolute paths
variables:             # collection-scoped variables (non-secret)
  baseUrl: "https://api.example.com"
stats:
  httpRequestCount: 1
  rpcMethodCount: 3
  itemCount: 4
  protosReady: true
createdAt: "2026-01-01T00:00:00Z"
updatedAt: "2026-01-01T00:00:00Z"
```

`protoRoots` are absolute paths recorded when the user picks a proto folder
(File → Open). They point at a proto repo or a monorepo `idl/` folder that
already exists on that machine. They are machine-local by design: collections
are not shared via Git in this format, so a teammate opens their own clone.

## requests/{name}.yml

One YAML file per request. Fields map 1:1 from the v1 `SavedRequest` JSON
(`backend/internal/localworkspace/types.go`):

```yaml
id: "req-1"
name: "Get User"
method: "GET"
url: "https://api.example.com/users/1"
headers:
  - key: "Accept"
    value: "application/x-protobuf"
body: []
timeoutSeconds: 30
```

gRPC requests also carry `grpcFullMethod`, `protoMessage`, `responseType`,
`errorResponseType`, `httpBodyMode`, `rawJsonBody`, and `methodType` when set.
The file name is a slug of the request name plus a short id suffix when two
requests would collide.

## Environments and the secret split

`environments/{name}.yml` is the public file:

```yaml
name: "dev"
variables:
  baseUrl: "https://dev.example.com"
secretKeys:
  - "apiKey"
```

Secret values live only in `environments/{name}.local.yml` (same shape,
only the secret variables) or in the desktop secret store under Electron
`userData`. A secret value must never be written into the public file,
`owlpost.yml`, or a request file. `.owlpost/.gitignore` ignores
`*.local.yml` for users who copy `~/OwlPost/.owlpost` into a repo manually.

## Protos: protoRoots vs upload copies

- **protoRoots**: folders compiled in place. Nothing is copied. This is how a
  shared proto repo or monorepo IDL folder is used.
- **Upload**: the user picks `.proto` file(s); copies land in
  `.owlpost/collections/{slug}/protos/` (or `.owlpost/protos/global/` for
  global scope). The original path (e.g. `~/Downloads/foo.proto`) is never
  stored as the live path.
- Compile set for a collection = protoRoots + that collection's uploaded
  copies + workspace-global copies. Collection copies win on name conflicts,
  then protoRoots, then global.
- **Hash on Send**: the compile set is hashed (SHA-256 over sorted relative
  paths and contents). If the hash differs from the last compile, the
  registry reloads. There is no file watcher and no GitHub proto URL.

## v1 compatibility

Readers must accept both layouts. A v2 collection shadows a v1 blob with the
same `id`. Migration (`ConvertV1ToV2`) writes the v2 tree and leaves the v1
files in place; v1 files are only removed by an explicit later cleanup, so a
failed migration loses nothing.

## Privacy notes for contributors

- `~/OwlPost` is a private per-user directory. Saved request files can
  contain header values a user typed (including tokens), exactly as in the
  v1 JSON format. Never commit `~/OwlPost`, paste its files into issues, or
  include it in bug-report bundles without redacting header/variable values.
- `protoRoots` values are absolute machine-local paths. They are stored only
  in the local `owlpost.yml`; they are never sent to the cloud API.
- Test fixtures in this repo use only fake values (`example.com`,
  `https://dev.example.com`, placeholder keys). Do not add real tokens,
  internal hostnames, or personal paths to fixtures, docs, or tests.

## What MCP reads

MCP (`owlpost_list_*`, `owlpost_run_*`) reads this same tree under
`~/OwlPost`, including public environment files for the active environment.
Tool output uses collection and request names only, never ids or paths.
