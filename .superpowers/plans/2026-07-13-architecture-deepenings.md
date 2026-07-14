# Architecture Deepenings — Program Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Land the seven grilled deepenings in ranked build order so dual-path CRUD, handler SQL, and scattered auth/update helpers become deep modules with clear seams — without changing product behavior unless a decision explicitly allows it.

**Architecture:** Execute as seven sequential phases. Each phase ships independently (tests green, commit(s) landed). Spec source of truth: `CONTEXT.md`. Already landed (skip): UpdateRetryController, PendingUpdateLifetime, TransportRouter, ProtoCodec, Identity (login-only).

**Tech Stack:** Go (Gin, pgx, zerolog), Electron main/preload (TypeScript), React frontend (Vite, Vitest), Postgres.

## Global Constraints

- Spec / decisions: `CONTEXT.md` — do not re-litigate settled A/B/C choices mid-implementation.
- Vocabulary: module, interface, depth, seam, adapter, leverage, locality (not substitute “service/API/boundary” as synonyms in new docs).
- No product behavior change unless a decision says so (e.g. missing vars stay intact).
- Backend: Handler → Service → Repository; inject deps; `ctx context.Context` on exported methods; wrap errors with `%w`; no new globals.
- Frontend stranglers keep existing export names (`collectionsApi`, `runnerApi.run`, etc.) until callers migrate inside the same PR.
- Commit per task (or per logical task group) with concise why-focused messages; do not push unless asked.
- Do not implement themes/menus/`main.ts` carve-outs beyond AuthHandoff scope.

## Program build order

| Phase | Module | Rough size | Depends on |
|-------|--------|------------|------------|
| A | VariableSubstitute | S | — |
| B | WorkspaceBackend | M | — |
| C | AuthHandoff | M | — |
| D | ProtoPersistence | M | Identity patterns (already landed) |
| E | Ownership | M–L | Identity |
| F | Workspace collections | L | Ownership preferred first |
| G | SampleSeed | M | Workspace collections preferred |

Optional parallel after A: B∥C front/desktop and D backend.

---

## File map (all phases)

### Phase A — VariableSubstitute
- Modify: `frontend/src/lib/variables.ts` — add `substituteVariables`
- Modify: `frontend/src/lib/variables.test.ts` — unit tests
- Modify: `frontend/src/lib/api.ts` — `runnerApi.run` uses helper
- Modify: `frontend/src/components/RequestEditor.tsx` — url/headers memos use helper

### Phase B — WorkspaceBackend
- Create: `frontend/src/lib/workspaceBackend.ts` — interface + `resolveWorkspaceBackend()`
- Create: `frontend/src/lib/workspaceBackend.cloud.ts` — cloud HTTP adapter
- Create: `frontend/src/lib/workspaceBackend.guest.ts` — guest IPC adapter (private installId/ensure)
- Create: `frontend/src/lib/workspaceBackend.test.ts` — resolve + thin mocks
- Modify: `frontend/src/lib/api.ts` — strangler `collectionsApi` / `environmentsApi` / request mutations through seam

### Phase C — AuthHandoff
- Create: `desktop/src/auth-handoff.ts` — orchestrator (login + logout)
- Create: `desktop/scripts/auth-handoff.test.js` — decision/flow unit tests where pure
- Modify: `desktop/src/main.ts` — wire adapters (windows, cookie, IPC, navigate)
- Touch preload only if IPC signatures change (prefer keep)

### Phase D — ProtoPersistence
- Modify: `backend/internal/registry/repository.go` (+ interface if extracting) — owner-aware protobufs SQL
- Modify: `backend/internal/registry/service.go` — CRUD methods
- Create: `backend/internal/registry/protobufs_test.go` (or extend service tests) — mock repo
- Modify: `backend/internal/httpapi/protobufshandler.go` — remove `api.pool` SQL for global protobufs
- Modify: `backend/internal/httpapi/router.go` / wiring as needed

### Phase E — Ownership
- Create: `backend/internal/ownership/service.go`
- Create: `backend/internal/ownership/repository.go` (Postgres)
- Create: `backend/internal/ownership/service_test.go`
- Modify: `backend/internal/httpapi/auth.go` / delete-account handler — `DeleteLocalData`
- Modify: `backend/internal/httpapi/auth_context.go` — `SyncWorkspaceOwnership` on login path
- Modify: `backend/internal/httpapi/router.go` — wire Ownership

### Phase F — Workspace collections
- Create/extend: `backend/internal/workspace/repository.go` (interface)
- Create: `backend/internal/workspace/postgres.go` — collections CRUD + owner predicates
- Create/extend: `backend/internal/workspace/memory.go` — InMemory adapter
- Modify: `backend/internal/workspace/service.go` — `ctx` + owner-aware collections API
- Modify: `backend/internal/httpapi/collectionshandler.go` — no collections SQL; call service
- Modify: tests under `backend/internal/workspace/` and handler tests as needed

### Phase G — SampleSeed
- Create: `backend/internal/sampleseed/service.go` — `Ensure(ctx, owner)`
- Create: `backend/internal/sampleseed/writer.go` — SeedWriter interface
- Create: `backend/internal/sampleseed/postgres_writer.go`
- Create: `backend/internal/sampleseed/service_test.go`
- Modify: `backend/internal/httpapi/sample_seed.go` — thin or delete; handler calls Ensure
- Modify: `backend/internal/httpapi/collectionshandler.go` — best-effort Ensure on list

---

# Phase A: VariableSubstitute

**Goal:** One pure `substituteVariables(text, vars)` used by `runnerApi.run` and `RequestEditor`.

**Locked decisions:** placement `variables.ts`; string-only; both call sites; leave unknown `{{…}}`; swallow replace errors.

### Task A1: `substituteVariables` + tests

**Files:**
- Modify: `frontend/src/lib/variables.ts`
- Modify: `frontend/src/lib/variables.test.ts`

**Interfaces:**
- Produces: `substituteVariables(text: string, vars: Record<string, string>): string`

- [ ] **Step 1: Write failing tests**

Append to `variables.test.ts`:

```ts
import { substituteVariables } from './variables';

describe('substituteVariables', () => {
  it('replaces known keys with whitespace-tolerant placeholders', () => {
    expect(substituteVariables('https://{{ host }}/{{path}}', { host: 'api.example', path: 'v1' }))
      .toBe('https://api.example/v1');
  });

  it('leaves unknown placeholders intact', () => {
    expect(substituteVariables('{{known}}-{{missing}}', { known: 'x' })).toBe('x-{{missing}}');
  });

  it('treats nullish values as empty string', () => {
    expect(substituteVariables('a{{k}}b', { k: undefined as unknown as string })).toBe('ab');
  });

  it('returns non-stringish input coerced via String for empty', () => {
    expect(substituteVariables('', {})).toBe('');
  });
});
```

- [ ] **Step 2: Run tests — expect fail**

```bash
cd frontend && npm run test:run -- src/lib/variables.test.ts
```

Expected: FAIL — `substituteVariables` not exported.

- [ ] **Step 3: Implement**

Add to `variables.ts`:

```ts
function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Replace `{{ key }}` placeholders. Unknown keys left intact. Replace errors swallowed. */
export function substituteVariables(text: string, vars: Record<string, string>): string {
  if (typeof text !== 'string') return text as unknown as string;
  let out = text;
  try {
    for (const [k, v] of Object.entries(vars || {})) {
      out = out.replace(new RegExp(`\\{\\{\\s*${escapeRegExp(k)}\\s*\\}}`, 'g'), String(v ?? ''));
    }
  } catch {
    // leave `out` as last good value
  }
  return out;
}
```

- [ ] **Step 4: Run tests — expect pass**

```bash
cd frontend && npm run test:run -- src/lib/variables.test.ts
```

- [ ] **Step 5: Commit**

```bash
git add frontend/src/lib/variables.ts frontend/src/lib/variables.test.ts
git commit -m "$(cat <<'EOF'
Extract substituteVariables into variables.ts.

Keeps {{var}} resolution testable and shared without changing unknown-placeholder behavior.
EOF
)"
```

### Task A2: Wire `runnerApi.run` + RequestEditor

**Files:**
- Modify: `frontend/src/lib/api.ts` (around `runnerApi.run` resolve block ~1242–1280)
- Modify: `frontend/src/components/RequestEditor.tsx` (~971–995)

**Interfaces:**
- Consumes: `substituteVariables` from `./variables` / `../lib/variables`

- [ ] **Step 1: Replace inline resolve in `api.ts`**

Import `substituteVariables`. Replace `resolveText` / `escapeRegExp` with:

```ts
const resolveText = (input: unknown): unknown => {
  if (typeof input !== 'string') return input;
  return substituteVariables(input, variables);
};
```

Keep the same field walk (url, headers, body, rawJsonBody, bodyMessages).

- [ ] **Step 2: Replace RequestEditor loops**

Import `substituteVariables`. Use:

```ts
const resolvedUrl = React.useMemo(() => {
  const r = (url || '').trim();
  if (!r) return r;
  return substituteVariables(r, mergedVariables);
}, [url, mergedVariables]);

const resolvedHeaders = React.useMemo(() => {
  const out: Record<string, string> = {};
  headers.forEach((h) => {
    if (!h.key.trim()) return;
    out[h.key.trim()] = substituteVariables(String(h.value ?? ''), mergedVariables);
  });
  return out;
}, [headers, mergedVariables]);
```

Remove local `escapeRegExp` if unused.

- [ ] **Step 3: Verify**

```bash
cd frontend && npm run test:run -- src/lib/variables.test.ts
```

Manual smoke (optional): open RequestEditor, set `{{host}}` with env var, run unary — URL resolves.

- [ ] **Step 4: Commit**

```bash
git add frontend/src/lib/api.ts frontend/src/components/RequestEditor.tsx
git commit -m "$(cat <<'EOF'
Use substituteVariables in runner and RequestEditor.

Removes duplicated replace loops while preserving field-by-field walks.
EOF
)"
```

**Phase A done when:** both call sites share one helper; unknowns intact; tests green.

---

# Phase B: WorkspaceBackend

**Goal:** `resolveWorkspaceBackend()` → guest | cloud adapters; strangler via existing `collectionsApi` / `environmentsApi` / request mutation exports.

**Locked:** surface = collections + envs + explicit request methods; bootstrap private to guest; resolve every call via `isGuestLocalMode()`; prefs out.

### Task B1: Interface + resolve + tests

**Files:**
- Create: `frontend/src/lib/workspaceBackend.ts`
- Create: `frontend/src/lib/workspaceBackend.test.ts`

**Interfaces:**
- Produces:

```ts
export type WorkspaceBackend = {
  listCollections(): Promise</* Collection */ unknown[]>;
  getCollection(id: string): Promise<unknown>;
  createCollection(data: unknown): Promise<unknown>;
  updateCollection(id: string, data: unknown): Promise<unknown>;
  deleteCollection(id: string): Promise<void>;
  listEnvironments(collectionId?: string): Promise<unknown[]>;
  // …match existing environmentsApi signatures from api.ts
  createRequest(collectionId: string, data: unknown): Promise<unknown>;
  updateRequest(collectionId: string, requestId: string, data: unknown): Promise<unknown>;
  deleteRequest(collectionId: string, requestId: string): Promise<void>;
};

export function resolveWorkspaceBackend(): WorkspaceBackend;
```

Use real types from `frontend/src/lib/types.ts` when implementing (do not invent parallel Collection shapes).

- [ ] **Step 1: Write failing test for resolve**

```ts
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { resolveWorkspaceBackend } from './workspaceBackend';

vi.mock('./config', () => ({
  isGuestLocalMode: vi.fn(),
}));

import { isGuestLocalMode } from './config';

describe('resolveWorkspaceBackend', () => {
  afterEach(() => vi.resetAllMocks());

  it('returns guest adapter when guest mode', () => {
    vi.mocked(isGuestLocalMode).mockReturnValue(true);
    const a = resolveWorkspaceBackend();
    const b = resolveWorkspaceBackend();
    expect(a).not.toBeNull();
    // Resolve every call: may be new object or same factory — assert mode via a brand or listCollections spy later
    expect(isGuestLocalMode).toHaveBeenCalled();
    void b;
  });

  it('returns cloud adapter when not guest', () => {
    vi.mocked(isGuestLocalMode).mockReturnValue(false);
    const backend = resolveWorkspaceBackend();
    expect(backend).toBeTruthy();
  });
});
```

Refine once adapters export `kind: 'guest' | 'cloud'` for assertions (allowed test-only field) **or** spy method implementations.

- [ ] **Step 2: Implement resolve skeleton** that throws `not implemented` until B2/B3 (or wire empty adapters). Prefer: resolve returns stubs that throw so tests can check `kind`.

```ts
export function resolveWorkspaceBackend(): WorkspaceBackend {
  if (isGuestLocalMode()) return createGuestWorkspaceBackend();
  return createCloudWorkspaceBackend();
}
```

- [ ] **Step 3: Commit interface + resolve + tests**

### Task B2: Cloud adapter

**Files:**
- Create: `frontend/src/lib/workspaceBackend.cloud.ts`
- Modify: `workspaceBackend.ts` — import factory

- [ ] **Step 1:** Move current **non-guest** HTTP bodies from `collectionsApi` / `environmentsApi` / request helpers in `api.ts` into cloud adapter methods (byte-for-byte behavior).
- [ ] **Step 2:** Unit-test one method with `vi.mock` of `apiRequest` if practical; otherwise rely on strangler + existing integration paths.
- [ ] **Step 3: Commit**

### Task B3: Guest adapter

**Files:**
- Create: `frontend/src/lib/workspaceBackend.guest.ts`

- [ ] **Step 1:** Implement guest methods via `window.dh.*`. Hide `saveGuestCollection` document rewrite inside guest `createRequest` / `updateRequest` / `deleteRequest` (no whole-collection write on the public seam).
- [ ] **Step 2:** Keep `ensureGuestWorkspace` / installId **private** to this module (not on `WorkspaceBackend`).
- [ ] **Step 3: Commit**

### Task B4: Strangle `api.ts` facades

**Files:**
- Modify: `frontend/src/lib/api.ts`

- [ ] **Step 1:** Each `collectionsApi.*` / `environmentsApi.*` / request mutation becomes:

```ts
list: async () => resolveWorkspaceBackend().listCollections(),
```

Remove `if (isGuestLocalMode())` branches from those methods.

- [ ] **Step 2:** Run frontend tests; smoke guest list + cloud list.
- [ ] **Step 3: Commit**

**Phase B done when:** no dual-write `if (isGuestLocalMode)` in those facades; App cold-start unchanged; prefs untouched.

---

# Phase C: AuthHandoff

**Goal:** Desktop-main orchestrator for login **and** logout: open auth → deep-link drain → set/clear cookie → `session-changed` → navigate. Renderer keeps `/me` + guest cold-start.

### Task C1: Extract orchestrator module

**Files:**
- Create: `desktop/src/auth-handoff.ts`
- Modify: `desktop/src/main.ts`

**Interfaces (sketch — match existing helpers when moving):**

```ts
export type AuthHandoffDeps = {
  openAuthWindow: (loginUrl: string) => Promise<{ /* existing OpenAuthWindowResult */ }>;
  handleAuthDeepLink: (url: string) => Promise<void>;
  setSessionCookieFromCallback: (params: URLSearchParams) => Promise<void>;
  clearBackendSessionCookie: (reason: string) => Promise<void>;
  emitSessionChanged: (authenticated: boolean) => void;
  navigateMainWindow: (url: string) => void;
  log: { info: Function; error: Function };
};

export function createAuthHandoff(deps: AuthHandoffDeps): {
  beginLogin(loginUrl: string): Promise<void>;
  completeLogout(returnTo?: string): Promise<void>;
  onProtocolUrl(url: string): Promise<void>;
};
```

- [ ] **Step 1:** Move sequencing currently spanning `openAuthWindow`, protocol handler auth branch (~2234+), and `dh:complete-logout` into `createAuthHandoff`. Leave Electron BrowserWindow / `session.cookies` as deps closures from `main.ts`.
- [ ] **Step 2:** Add `desktop/scripts/auth-handoff.test.js` for pure sequencing with fake deps (login success emits authenticated; logout clears then emits false).
- [ ] **Step 3:** Wire IPC handlers to handoff; run `npm run build` in `desktop/`.
- [ ] **Step 4: Commit**

**Phase C done when:** login + logout path both go through handoff; App `/me` unchanged.

---

# Phase D: ProtoPersistence

**Goal:** Global `protobufs` CRUD SQL lives in `registry` Repository; Handler → `registry.Service` → Repository; owner-aware (`owner_id` + `ctx`). Collection protobufs = **out of scope** (slice 2).

### Task D1: Repository methods + service API

**Files:**
- Modify: `backend/internal/registry/repository.go`
- Modify: `backend/internal/registry/service.go`
- Create: `backend/internal/registry/protobuf_persist_test.go` (service + mock repo)

**Interfaces (add; names may align to existing handler ops):**

```go
type ProtobufRepository interface {
  ListProtobufs(ctx context.Context, ownerID uuid.UUID) ([]ProtobufRow, error)
  InsertProtobuf(ctx context.Context, row ProtobufRow) (uuid.UUID, error)
  SoftDeleteProtobufs(ctx context.Context, ownerID uuid.UUID, name string, version *int) error
  // Activate / hash-dedupe helpers matching current upload path in protobufshandler.go
}
```

- [ ] **Step 1:** Write service tests with mock repo (list/insert/delete owner scoped).
- [ ] **Step 2:** Move SQL from `protobufshandler.go` (global paths only) into repository — preserve hash-dedupe / active-flag behavior.
- [ ] **Step 3:** `go test ./internal/registry/ -count=1`
- [ ] **Step 4: Commit**

### Task D2: Handler strangler

**Files:**
- Modify: `backend/internal/httpapi/protobufshandler.go`
- Ensure `api.registry` is used (already on `API`); no `api.pool` Exec/Query for **global** protobufs routes.

- [ ] **Step 1:** Handlers parse request, resolve AuthUser, call `api.registry.*`, map errors to status codes.
- [ ] **Step 2:** Leave `collection_protobufs` SQL as-is (slice 2).
- [ ] **Step 3:** Run relevant backend tests; commit.

**Phase D done when:** global protobuf upload/list/delete has no handler SQL; owner always passed.

---

# Phase E: Ownership

**Goal:** Sibling package: `DeleteLocalData(ctx, uid, ownerSub)` hard-fail; `SyncWorkspaceOwnership(ctx, canonical, sub, staleIDs)` best-effort (reconcile+reclaim inside). No Identity dependency inside Ownership.

### Task E1: Package + tests

**Files:**
- Create: `backend/internal/ownership/service.go`
- Create: `backend/internal/ownership/repository.go`
- Create: `backend/internal/ownership/service_test.go`

**Interfaces:**

```go
type Repository interface {
  DeleteLocalData(ctx context.Context, userID uuid.UUID, ownerSub string) error
  ReconcileAndReclaim(ctx context.Context, canonical uuid.UUID, sub string, staleOwnerIDs []uuid.UUID) (stats map[string]int64, err error)
}

type Service struct { repo Repository; logger zerolog.Logger }

func (s *Service) DeleteLocalData(ctx context.Context, userID uuid.UUID, ownerSub string) error
func (s *Service) SyncWorkspaceOwnership(ctx context.Context, canonical uuid.UUID, sub string, staleOwnerIDs []uuid.UUID) error
```

- [ ] **Step 1:** Mock-repo unit tests: Sync wraps repo error and returns it; Delete propagates.
- [ ] **Step 2:** Move SQL from `auth_context.go` reclaim/reconcile helpers and delete-account purge into Postgres repository (behavior-preserving).
- [ ] **Step 3:** `go test ./internal/ownership/ -count=1` + commit.

### Task E2: Wire handlers

**Files:**
- Modify: `backend/internal/httpapi/router.go` — `ownership.NewService(...)` on API
- Modify: delete-account handler — `identity.LookupUserID` then `ownership.DeleteLocalData` (hard-fail)
- Modify: `auth_context.go` / auth callback path — call `SyncWorkspaceOwnership` best-effort (log + continue)

- [ ] **Step 1:** Remove inlined reclaim SQL from handlers.
- [ ] **Step 2:** Run `go test ./internal/httpapi/ -count=1` (auth reclaim tests).
- [ ] **Step 3: Commit**

**Phase E done when:** handlers own OIDC/session only; Ownership owns purge/sync SQL.

---

# Phase F: Workspace collections strangler

**Goal:** Collections CRUD (+ owner predicates) through Workspace service + Postgres/InMemory adapters. Handlers stop owning collections SQL. Sample seed stays out.

### Task F1: Owner-aware repository interface

**Files:**
- Create: `backend/internal/workspace/repository.go` (interface)
- Extend or replace: existing `store` usage for collections only

**Interfaces:**

```go
type CollectionsRepository interface {
  ListByOwner(ctx context.Context, ownerID uuid.UUID, ownerSub string) ([]*types.Collection, error)
  GetByID(ctx context.Context, id string, ownerID uuid.UUID, ownerSub string) (*types.Collection, error)
  Create(ctx context.Context, c *types.Collection) error
  Update(ctx context.Context, c *types.Collection) error
  Delete(ctx context.Context, id string, ownerID uuid.UUID, ownerSub string) error
}
```

Match real column predicates currently in `collectionshandler.go` / `scanCollectionsForUser`.

- [ ] **Step 1:** InMemory adapter implementing interface (copy semantics from current in-memory store for collections).
- [ ] **Step 2:** Service methods take `ctx` + owner; tests with memory adapter.
- [ ] **Step 3: Commit**

### Task F2: Postgres adapter + handler cutover

**Files:**
- Create: `backend/internal/workspace/postgres_collections.go`
- Modify: `backend/internal/httpapi/collectionshandler.go` — list/create/get/update/delete collections only
- Modify: server wiring so production uses Postgres when pool != nil

- [ ] **Step 1:** Move SQL from handler into Postgres adapter.
- [ ] **Step 2:** Handler calls `api.workspace.*` only for those routes; delete `if api.pool` for collections CRUD.
- [ ] **Step 3:** Do **not** move sample seed yet.
- [ ] **Step 4:** `go test ./internal/workspace/ ./internal/httpapi/ -count=1` + commit.

**Phase F done when:** collections CRUD has one production path (service→repo); requests/envs/prefs still dual-path OK.

---

# Phase G: SampleSeed

**Goal:** Sibling module `Ensure(ctx, owner)`; SeedWriter coarse port; Postgres writer; trigger **only** `GET /collections`; caller best-effort.

### Task G1: SeedWriter + Ensure

**Files:**
- Create: `backend/internal/sampleseed/writer.go`
- Create: `backend/internal/sampleseed/postgres_writer.go`
- Create: `backend/internal/sampleseed/service.go`
- Create: `backend/internal/sampleseed/service_test.go`

**Interfaces:**

```go
type SeedWriter interface {
  FindSample(ctx context.Context, ownerID uuid.UUID) (found bool, collectionID string, version int, err error)
  InsertSampleBundle(ctx context.Context, ownerID uuid.UUID, bundle SampleBundle) error
  UpgradeSample(ctx context.Context, ownerID uuid.UUID, collectionID string, bundle SampleBundle) error
  GetSeedPrefs(ctx context.Context, ownerID uuid.UUID) (seeded bool, version int, err error)
  SetSeedPrefs(ctx context.Context, ownerID uuid.UUID, seeded bool, version int) error
}

func (s *Service) Ensure(ctx context.Context, ownerID uuid.UUID) error
```

- [ ] **Step 1:** Port logic from `sample_seed.go` behind Ensure + writer (keep template version constant in sync with desktop comment).
- [ ] **Step 2:** Mock writer unit tests for insert vs upgrade branches.
- [ ] **Step 3: Commit**

### Task G2: List trigger

**Files:**
- Modify: `backend/internal/httpapi/collectionshandler.go` `listCollections`
- Delete or shrink: `backend/internal/httpapi/sample_seed.go`
- Wire SampleSeed on API in `router.go`

- [ ] **Step 1:** After auth on list:

```go
if api.sampleSeed != nil {
  if err := api.sampleSeed.Ensure(ctx, user.UserID); err != nil {
    api.logger.Warn().Err(err).Msg("sample seed ensure failed")
  }
}
```

- [ ] **Step 2:** Confirm no Ensure on login/Ownership sync.
- [ ] **Step 3:** Tests + commit.

**Phase G done when:** seed logic is not Gin-local; list remains best-effort.

---

## Cross-cutting verification

After each phase:
- Frontend: `cd frontend && npm run test:run` (scoped ok; full before merging multi-phase).
- Desktop (C): `cd desktop && npm run build` (+ new auth-handoff test script).
- Backend (D–G): `cd backend && go test ./internal/... -count=1`.

Update `CONTEXT.md` only when a phase lands with a one-line “landed” decision entry.

---

## Self-review (plan vs spec)

| Spec item | Task |
|-----------|------|
| VariableSubstitute string-only + both call sites + leave unknowns | A1–A2 |
| WorkspaceBackend resolve-live + collections/envs/explicit requests + private guest bootstrap | B1–B4 |
| AuthHandoff orchestrator login+logout; App keeps /me | C1 |
| ProtoPersistence deepen registry; globals; owner-aware; Handler→Service→Repo | D1–D2 |
| Ownership sibling; Sync best-effort; Delete hard-fail; no Identity inside | E1–E2 |
| Workspace strangler collections first; Postgres+InMemory; seed out of slice 1 | F1–F2 |
| SampleSeed sibling Ensure; SeedWriter coarse; GET /collections; best-effort | G1–G2 |
| Prefs / collection_protobufs / desktop sample / Theme carve | Explicitly out of scope |

No intentional TBD placeholders; Phase B/C/D/E/F/G leave some signature details to be aligned with current function names during implementation (copy from existing files — do not invent alternate Collection shapes).

---

## Execution notes

- Prefer **one phase per PR** for reviewability (A alone is fine for first merge).
- Within a phase, use subagent-driven-development task-by-task.
- If a phase grows too large mid-flight, split remaining tasks into `docs/superpowers/plans/2026-07-13-<phase>.md` without changing decisions.
