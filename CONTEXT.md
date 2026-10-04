# Owlpost domain & architecture notes

Living glossary. Update when terms crystallize in design sessions.

## Desktop updates

| Term | Meaning |
|------|---------|
| **Update Retry Controller** | Decision-only module (`update-retry-controller.ts`): classifies updater failures and returns actions (`retry` / `toast` / `suppress`). Does not own Electron timers or `autoUpdater` calls — main is the adapter. |
| **Update check episode** | Period from first toasted (or suppressed-after-exhaust) failure until success or a manual check resets counters/toast-once. |
| **Ready to install** | An update package is downloaded and waiting for user Install Now; error toasts must not replace that CTA. |
| **TransportRouter** | Frontend seam (`resolveTransport` / `transportRouter.ts`): shared path selection for unary run + stream open. `runnerApi.run` and stream open helpers call it (strangler). Does not own `{{var}}` resolution, ProtoCodec, collections CRUD, or stream send/end. |
| **ProtoCodec** | Sibling (`protoCodec.ts`): encode/decode via cloud or sidecar. Cloud request attached from `api.ts`. |
| **Identity** | Backend login-identity only (`EnsureUser` / `LookupUserID` + profile coalesce). Not account teardown or owner migration. |
| **Ownership** | Sibling to Identity. **DeleteLocalData**(uid, ownerSub) and **SyncWorkspaceOwnership**(canonical, sub, staleIDs). Sync best-effort; Delete hard-fail. Handler resolves uid via Identity before Delete. Owner-row predicates stay with Workspace. _Avoid_: Identity dep inside Ownership; exposing Reclaim/Reconcile separately. |
| **AuthHandoff** | Desktop-main orchestrator for sign-in **and** sign-out: open auth / intercept logout → cookie set or clear → emit session-changed → navigate. Main/preload are adapters. Renderer keeps `/me` refresh and guest cold-start. Not a policy-only helpers bag. |
| **WorkspaceBackend** | Frontend seam: `resolveWorkspaceBackend()` → guest IPC or cloud HTTP adapter. **v1** = collections + environments + **explicit request methods** (guest adapter hides whole-collection write). `ensureGuestWorkspace` / installId are **private to the guest adapter**; App keeps cold-start. Prefs deferred. **Resolve on every call** via `isGuestLocalMode()` (same as TransportRouter). Strangler via existing `collectionsApi` / `environmentsApi` / `requestsApi`. TransportRouter stays run-path only. |
| **Workspace** | Backend module for collections / requests / environments / preferences persistence. Postgres + InMemory adapters at one seam; handlers must not own SQL. Migrated by domain strangler; **collections first**. Sample seed stays out of slice 1. |
| **SampleSeed** | Sibling to Workspace. Onboarding: versioned sample collection (+ proto/requests), prefs, locks, upgrade-in-place. Public iface ≈ `Ensure(ctx, owner)`. **SeedWriter** = coarse seed-shaped port (`FindSample` / `InsertSampleBundle` / `UpgradeSample` / prefs); Postgres adapter now; Workspace may implement later. **v1 = cloud/backend only**; desktop seed deferred. Trigger: **`GET /collections` only**. Failure: **best-effort** at caller. Not Workspace CRUD; not buried in Gin. |
| **ProtoPersistence** | Deepen **`registry.Repository`** as the single SQL seam. Call path: **Handler → `registry.Service` → Repository**. **v1 = global `protobufs` CRUD** (owner-aware: `owner_id` + `ctx` on list/insert/activate/soft-delete + owner-scoped loads). Collection protobufs = slice 2. Cloud handlers must not keep parallel `api.pool` SQL for that surface. Not a new ProtoStore; not Workspace. |
| **VariableSubstitute** | Pure helper on `variables.ts`: **`substituteVariables(text, vars): string` only**. **v1 call sites:** `runnerApi.run` + `RequestEditor` (url/headers). Unknown placeholders left intact; replace errors swallowed. Call sites keep field walks. Not a deep walker; not TransportRouter. **Landed** on `feat/variable-substitute-sdd` (Phase A). |
| **PendingUpdateLifetime** | Two process-local policy modules: disk (`pending-update-disk.ts` in main) and toast (`pendingUpdateToast.ts` in renderer). Version “still newer?” via IPC. Clear ownership stays split. |

## Decisions (session)

- **2026-07-12** — Update Retry Controller shape **A (decision-only)**: returns actions; main schedules retries and IPC. Rejected **B (orchestrator)** that owns timers + `checkForUpdates`.
- **2026-07-12** — **Ready to install** is internal controller state (`markReadyToInstall`); `onFailure` yields `suppress` while ready. Episode reset does not clear ready-to-install.
- **2026-07-12** — **Pending-Update Lifetime (#4)** stays a separate deepen; do not fold disk/localStorage lifetime into Update Retry Controller.
- **2026-07-12** — Workspace Execution first seam is **TransportRouter** (run-path only). Variable resolution stays a pure helper; collections/environments facades out of scope for the first deepen.
- **2026-07-12** — TransportRouter **v1 includes stream open** (client/server/bidi open + cancel) alongside unary `executeRun` — not unary-only.
- **2026-07-12** — Stream **send/end** stay outside TransportRouter (thin `streamId` wrappers); path choice lives only in open/cancel + unary run.
- **2026-07-12** — Transport path selection uses a **shared `resolveTransport(ctx)`**; reject per-method if/else inside the router.
- **2026-07-12** — **ProtoCodec** is a sibling module (encode/decode). Not folded into TransportRouter’s public interface; adapters + send/end call it.
- **2026-07-12** — TransportRouter lands as a **strangler via existing exports** (`runnerApi.run`, stream open helpers keep signatures); no hard cutover package. Collections CRUD untouched.
- **2026-07-12** — Auth deepen = **Identity service + repo behind handlers**; OIDC HTTP stays in handlers. Reject one-pass Auth0+SQL mega-module.
- **2026-07-12** — Identity **v1 = login-identity only** (ensure/lookup/profile on login). Delete-account, stale-owner reclaim, Auth0 Admin deferred.
- **2026-07-12** — Identity ensure failure is **best-effort**: service returns error; handler logs and continues OIDC login (may omit `user_id`). Do not fail the callback on DB hiccups in v1.
- **2026-07-12** — Pending-Update Lifetime = **two stores + shared policy** (not one blob). Disk = post-restart notes; localStorage = Install Now toast/dismiss.
- **2026-07-12** — Pending-Update policy is **process-local + IPC** (no new `packages/`); main owns disk lifetime + version compare; renderer owns toast lifetime and calls `isUpdateNewer`.
- **2026-07-12** — Pending-Update **clear ownership stays split**: renderer clears localStorage on Install Now; main writes/consumes/deletes disk marker. Retry controller does not own store clears.
- **2026-07-12** — Carve `main.ts` **only** along update-retry + pending-disk seams (#1 / #4). Theme, deep links, auth window, menus stay in main until they fail their own deletion test.
- **2026-07-12** — Candidate **#5 is not a separate epic** — file extraction is a side effect of implementing #1 and #4.
- **2026-07-12** — TransportRouter v1 landed: `resolveUnaryTransport` / `resolveStreamOpenTransport` + ProtoCodec sibling; `runnerApi.run` / stream open stranglers keep signatures.
- **2026-07-12** — Identity v1 landed: `internal/identity` service + postgres repo; `auth` callback / `resolveAuthUser` call service; delete/reclaim/Auth0 Admin stay in handlers.
- **2026-07-13** — Ownership deepen = **sibling package** to Identity (not expand Identity, not fold into Workspace). Delete-account purge + reclaim/reconcile move behind Ownership; OIDC/session stay in handlers.
- **2026-07-13** — Ownership **v1 interface** = Purge + Reclaim + Reconcile only. Shared owner WHERE predicates deferred to Workspace deepen.
- **2026-07-13** — Ownership login path = **one** `SyncWorkspaceOwnership` (reconcile + reclaim inside). Purge = separate `DeleteLocalData`. Session cookie updates stay in handlers.
- **2026-07-13** — `SyncWorkspaceOwnership` failures are **best-effort** (handler logs, auth continues). `DeleteLocalData` remains **hard-fail**.
- **2026-07-13** — Delete-account: handler resolves `user_id` (session → `identity.LookupUserID`); Ownership only runs `DeleteLocalData(ctx, uid, ownerSub)`. No Identity dep inside Ownership.
- **2026-07-13** — Workspace deepen = **strangler by domain** (collections → requests → envs → prefs). Not a single big-bang SQL move.
- **2026-07-13** — Workspace strangler **slice 1 = collections** (CRUD + owner predicates). Requests/envs/prefs follow.
- **2026-07-13** — Workspace seam has **two adapters**: Postgres (prod) + InMemory (tests / no-DB). Kill handler `if pool` as each domain migrates — not two production paths.
- **2026-07-13** — Sample seed stays out of Workspace slice 1; extract as SampleSeed module (#5) after collections land.
- **2026-07-13** — Desktop AuthHandoff = **orchestrator** (not policy-only helpers, not file-split). Owns open → deep-link drain → cookie → session-changed → navigate.
- **2026-07-13** — AuthHandoff **v1 includes logout** (clear cookie + navigate), not login-only.
- **2026-07-13** — AuthHandoff ends at cookie + `session-changed`; App keeps `/me` + guest cold-start (guest bootstrap → GuestWorkspace #4).
- **2026-07-13** — Frontend guest/cloud CRUD = **WorkspaceBackend** seam (`resolveWorkspaceBackend` → guest|cloud adapters). Not a guest-only store bag; not TransportRouter.
- **2026-07-13** — WorkspaceBackend **v1 surface** = collections + environments + request mutations (close dual writers on `saveGuestCollection`). Prefs and bootstrap/cold-start stay out.
- **2026-07-13** — Request mutations = **explicit methods on WorkspaceBackend** (not get+merge via collections only; not guest-shaped `saveCollectionDocument`). Guest adapter owns document rewrite; cloud uses `/requests`.
- **2026-07-13** — Guest bootstrap / installId = **private to guest adapter** (not on WorkspaceBackend; not caller-supplied). App cold-start stays in App.
- **2026-07-13** — WorkspaceBackend **resolve-on-each-call** via `isGuestLocalMode()` (not cached session adapter; not a separate setWorkspaceBackend). Aligns with AuthHandoff + TransportRouter.
- **2026-07-13** — **#4 WorkspaceBackend settled** (shape C, surface B, request methods A, bootstrap private A, resolve live A). Next: SampleSeed (#5).
- **2026-07-13** — SampleSeed = **sibling to Workspace** with `Ensure(ctx, owner)` (not Workspace method; not httpapi-only file-split).
- **2026-07-13** — SampleSeed **v1 = backend/cloud only**; desktop guest seed stays separate. Shared template artifact deferred (follow-on, not C cross-runtime package).
- **2026-07-13** — SampleSeed writes through a **SeedWriter** port (not own forever-SQL; not blocked on full Workspace). Postgres adapter now; Workspace can implement later.
- **2026-07-13** — SampleSeed `Ensure` failure is **best-effort** at the caller (log + continue listing); module still returns the error.
- **2026-07-13** — SampleSeed `Ensure` trigger v1 = **`GET /collections` only** (not login / ownership sync).
- **2026-07-13** — SampleSeed **SeedWriter** = **coarse** seed-shaped methods (`FindSample` / `InsertSampleBundle` / `UpgradeSample` / prefs) — not fine Workspace CRUD mirror, not tx-shell with SQL in Ensure.
- **2026-07-13** — **#5 SampleSeed settled** (sibling A, cloud-only A, SeedWriter port C→coarse A, best-effort A, list trigger A). Next: Proto persistence (#6).
- **2026-07-13** — Proto persistence (#6) = deepen **`registry.Repository`** (not new ProtoStore; not Workspace).
- **2026-07-13** — Proto persist call path = **Handler → `registry.Service` → Repository** (not handlers→repo; not leave upload SQL in handlers).
- **2026-07-13** — Proto persistence **v1 = globals first** (full CRUD for `protobufs` + owner-scoped loads); collection_protobufs deferred to slice 2.
- **2026-07-13** — Proto Repository v1 is **owner-aware** (`owner_id` + `ctx`); do not route cloud paths through non-owner global writes.
- **2026-07-13** — **#6 ProtoPersistence settled** (registry deepen A, Service call path A, globals-first A, owner-aware A). Next: Variable substitute (#7).
- **2026-07-13** — Variable substitute lives in **`variables.ts`** as pure helpers (not sibling file; not leave inline in `api.ts`).
- **2026-07-13** — VariableSubstitute export = **`substituteVariables(text, vars)` string-only** (not deep walker; not export unused deep API).
- **2026-07-13** — VariableSubstitute **v1 call sites = both** `runnerApi.run` and `RequestEditor` url/headers (not runner-only).
- **2026-07-13** — VariableSubstitute missing vars = **leave unknown `{{…}}` intact**; swallow replace errors (not empty-string; not hard-fail).
- **2026-07-13** — **#7 VariableSubstitute settled** (placement A, string-only A, call sites B, missing-vars A). Architecture grill complete for this candidate set.
- **2026-07-13** — Suggested **build order** (pending deepenings): 1 VariableSubstitute → 2 WorkspaceBackend → 3 AuthHandoff → 4 ProtoPersistence → 5 Ownership → 6 Workspace collections → 7 SampleSeed.
- **2026-07-13** — Program implementation plan: [`docs/superpowers/plans/2026-07-13-architecture-deepenings.md`](docs/superpowers/plans/2026-07-13-architecture-deepenings.md) (phases A–G).

- **2026-07-13** — VariableSubstitute Phase A landed (`substituteVariables` + runner/RequestEditor wiring).
- **2026-07-13** — WorkspaceBackend Phase B landed (`resolveWorkspaceBackend` + guest/cloud adapters; collections/envs/request mutations strangled).
- **2026-07-13** — Guest WorkspaceBackend map→save must preserve disk-only `sampleSeedVersion` / `demoEndpointPending` (and `version`) so request mutations do not drop seed markers and trigger reseed.
- **2026-07-13** — AuthHandoff Phase C landed (desktop login+logout orchestrator; App /me unchanged).
- **2026-07-13** — ProtoPersistence Phase D landed (global protobufs Handler→registry.Service→Repository; collection_protobufs deferred).
- **2026-07-13** — Ownership Phase E landed (`authDeleteAccount` / `authCallback` / `resolveAuthUser` call `ownership.DeleteLocalData` / `SyncWorkspaceOwnership`; inline purge/reconcile/reclaim SQL removed from httpapi).
- **2026-07-13** — Workspace collections Phase F landed: single CRUD path (Handler → `workspace.Service` → `CollectionsRepository`, Postgres or Memory); `if api.pool` dual path removed from `listCollections`/`createCollection`/`getCollection`/`updateCollection`/`deleteCollection`. Sample seed and nested request/proto loading stay in httpapi for this slice.
- **2026-07-13** — SampleSeed Phase G landed: `internal/sampleseed` sibling package (`Service.Ensure` + `SeedWriter`/`PostgresWriter`) wired on `API.sampleSeed`; `listCollections` calls `api.sampleSeed.Ensure` directly (best-effort, log + continue); sample-seed SQL removed from `httpapi`.
