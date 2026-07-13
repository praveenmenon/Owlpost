# Desktop update retry policy

Living doc for Owlpost desktop auto-update resilience (sleep/wake, network flaps).  
**Update this file whenever related bugs or behavior changes land.**

## Problem

Closing the laptop lid (or other network interface changes) aborts in-flight Chromium HTTP requests with codes like `net::ERR_NETWORK_CHANGED`. `electron-updater` surfaces those as `error` events. Previously, every error was sent to the UI as a toast with the raw Chromium message — even though Try Again / a later check succeeded and an update was available.

## Architecture flow

```mermaid
sequenceDiagram
  participant OS
  participant Main as MainProcess
  participant Ctrl as UpdateRetryController
  participant EU as electronUpdater
  participant UI as UpdateNotification

  OS->>Main: resume or unlock-screen
  Main->>Main: delay 3s (deduped timer)
  Main->>EU: checkForUpdates
  EU-->>Main: error ERR_NETWORK_CHANGED
  Main->>Main: handleAutoUpdaterFailure (classify + counters)
  alt retry
    Main->>Main: silent backoff checkForUpdates
    Note over Main,UI: No update-error IPC
  else toast
    Main->>UI: canned update-error (once per episode)
  else suppress
    Note over Main: ready-to-install / toast-once / duplicate
  end
  EU-->>Main: update-downloaded
  Main->>Ctrl: resetEpisode + markReadyToInstall
  Main->>UI: update-downloaded / Install Now
```

1. `triggerUpdateCheckDebounced` → `autoUpdater.checkForUpdates()` (+ `downloadPromise.catch`).
2. Failures go through `handleAutoUpdaterFailure` in main: `classifyUpdateNetworkError` + **main-owned** flap/dns counters / toast latch / ready-to-install guard. Do **not** call `UpdateRetryController.onFailure` on this path — that would drop message-agnostic dedupe and superseded-retry refunds for an exact-message controller path.
3. Multi-source reports of the same failure (`error` event + promise `.catch`) are collapsed with a **message-agnostic** 2s time-window dedupe (`shouldIgnoreDuplicateUpdaterError`) so retry counters are not double-incremented when strings differ slightly. Episode reset (`resetUpdateErrorEpisode` / `resetUpdateErrorEpisodeState`) clears that dedupe timestamp along with retry counters and toast latch. `update-not-available` does **not** cancel a pending delayed check (`shouldClearPendingDelayedCheckOnEpisodeReset`) so an overlapping successful check cannot drop a newer failure's silent retry. `update-available` only ends the episode after confirming the feed version is strictly newer (`shouldEndErrorEpisodeOnUpdateAvailable`) so a stale/equal report cannot wipe retries or cancel a pending silent retry.
4. Transient tiers schedule a **deduped** delayed recheck; permanent / exhausted emit a **canned** `update-error` (once per offline episode). If resume/unlock (or another delayed check) supersedes an unfired `transient-retry`, that attempt's flap/dns budget is refunded (`refundSupersededTransientRetry`).
5. If `updateReadyToInstall`, skip retry/toast (protect Install Now). Main also calls controller `markReadyToInstall` / `resetEpisode` so that lifecycle stays in sync for a later full cutover.
6. On startup, restore `updateReadyToInstall` from a disk marker (or in-memory `autoUpdater` cache) when a newer package is already downloaded; clear the marker once that version is installed. Also send `update-downloaded` IPC so Install Now / Settings reflect the pending update. Without this, post-restart check failures incorrectly toast/retry while Install Now is still valid, and the UI stays blank despite a ready package. Disk policy lives in `pending-update-disk.ts` (parse/migrate/decide/build) with startup restore/clear policy in `update-ready-state.ts`.
7. Renderer also ignores error UI while state is already `downloaded`.

## Error tiers

| Tier | Examples | Retries | Delays |
|------|----------|---------|--------|
| `flap` | `ERR_NETWORK_CHANGED`, `ERR_NETWORK_IO_SUSPENDED`, `ERR_CONNECTION_RESET`, `ETIMEDOUT`, … | 3 | 2s, 5s, 15s |
| `dns` | `ERR_NAME_NOT_RESOLVED`, `ENOTFOUND`, `ECONNREFUSED` | 1 | 3s |
| `permanent` | signature / 404 / unknown | 0 | — |

Classifier / live episode policy: [`update-network-errors.ts`](./update-network-errors.ts).  
Controller (lifecycle only in production today; `onFailure` covered by unit tests for eventual cutover): [`update-retry-controller.ts`](./update-retry-controller.ts).

## Toast and analytics policy

- **Once per offline episode:** after a toast is shown, suppress further automatic `update-error` IPC until a check succeeds (`update-available` / `update-not-available` / `update-downloaded`) or the user manually checks (Try Again / Settings / menu).
- Manual checks queued before `autoUpdaterReady` preserve their source on flush (`mergePendingUpdateCheckSource` / `resolveFlushedUpdateCheckSource`) so `resetUpdateErrorEpisode("manual-check")` still clears the toast latch.
- **Canned UI strings** (chosen in main via `cannedMessageForTier`):
  - Network: `Couldn't check for updates. Check your connection and try again.`
  - Permanent: `Couldn't install this update. Please try again later or download from owlpostapp.com.`
- **Analytics** (`desktop_update_error`): only when toasting; include `error_tier` + truncated raw message. Silent retries are log-only.
- **Install Now:** never overwritten by an error toast (main + renderer).

## Platform notes

| Signal | Platforms |
|--------|-----------|
| `powerMonitor` `resume` | Windows, macOS, Linux (Ubuntu) |
| `powerMonitor` `unlock-screen` | Windows, macOS only |
| Periodic check (30 min) | All (covers minimize-only / no resume) |

Resume and unlock share one delayed-check timer with transient retries so they do not stack storms. Superseding an unfired `transient-retry` **refunds** that attempt's flap/dns budget. Resume/unlock checks **bypass** the 30s debounce after the 3s delay (otherwise a failed pre-sleep check would stamp the debounce clock and the post-wake check would be skipped). No focus-based recheck; no Linux D-Bus lock listener.

Retry always means **`checkForUpdates()` again** — not a separate `downloadUpdate()` / byte-range resume.

## Key files

| File | Role |
|------|------|
| [`update-retry-controller.ts`](./update-retry-controller.ts) | Decision-only module + unit tests; production currently uses `resetEpisode` / `markReadyToInstall` only (failure decisions stay in main) |
| [`update-network-errors.ts`](./update-network-errors.ts) | Classify tier, delays, canned copy, failure dedupe, episode-reset timer policy, superseded-retry refund, queued-check source merge/flush |
| [`pending-update-disk.ts`](./pending-update-disk.ts) | Post-restart marker parse/migrate/decide/build (fs stays in main) |
| [`update-ready-state.ts`](./update-ready-state.ts) | Startup restore/clear policy for ready-to-install |
| [`main.ts`](./main.ts) | Adapter: `handleAutoUpdaterFailure`, timers, `checkForUpdates`, resume/unlock, IPC, ready-marker / disk I/O |
| [`../../frontend/src/lib/pendingUpdateToast.ts`](../../frontend/src/lib/pendingUpdateToast.ts) | Install Now localStorage toast lifetime |
| [`../../frontend/src/components/UpdateNotification.tsx`](../../frontend/src/components/UpdateNotification.tsx) | Bottom toast; protect Install Now |
| [`../../frontend/src/components/SettingsModal.tsx`](../../frontend/src/components/SettingsModal.tsx) | Settings update copy; ignore error / not-available if pending update |
| [`../scripts/update-retry-controller.test.js`](../scripts/update-retry-controller.test.js) | Controller unit tests |
| [`../scripts/update-network-errors.test.js`](../scripts/update-network-errors.test.js) | Classifier / policy unit tests |
| [`../scripts/pending-update-disk.test.js`](../scripts/pending-update-disk.test.js) | Disk lifetime unit tests |
| [`../scripts/update-ready-state.test.js`](../scripts/update-ready-state.test.js) | Unit tests for startup ready restore |

## Manual verification

| Scenario | Expected |
|----------|----------|
| Sleep mid-check / mid-download, wake | No raw error toast; update proceeds or Install Now |
| Airplane mode until retries exhaust | One network canned toast; Try Again works when online |
| Install ready + later check fails | Install Now stays |
| Install ready + later check reports not-available | Settings keeps ready-to-install; no “latest version” copy |
| Restart with update already downloaded | `updateReadyToInstall` restored; `update-downloaded` IPC sent so Install Now / Settings reflect pending update; no error toast/retry storm |
| Install Now quit/install aborts | Ready-to-install marker kept on disk; Install Now / startup restore still work until install succeeds |
| Stale/equal `update-downloaded` while newer package pending | Ready-to-install marker preserved; Install Now still restores after restart |
| Newer updater cache + older disk marker on restore | Marker/IPC use preferred version; release notes from matching disk or updater — not the older marker |
| Overlapping check: failure schedules retry, then another check emits not-available | Silent retry still fires; not cancelled by episode reset |
| Overlapping check: failure schedules retry, then stale/equal update-available | Silent retry still fires; episode not reset until version is newer |
| Manual Check for Updates | Works; resets episode |
| Try Again while updater still initializing | Queued check flushes as manual source; toast latch clears; new error can toast |

## Changelog / decision log

- **2026-07-13** — Manual checks queued before `autoUpdaterReady` now preserve their source on flush (`mergePendingUpdateCheckSource` / `resolveFlushedUpdateCheckSource`). Root cause: early return skipped `resetUpdateErrorEpisode("manual-check")`, and flush used `queued-before-ready` (not manual), leaving `updateErrorToastShown` latched after Try Again during updater startup.
- **2026-07-13** — `update-available` only ends the error episode after confirming the feed version is strictly newer (`shouldEndErrorEpisodeOnUpdateAvailable`). Root cause: resetting before the version gate wiped retry counters and cancelled a pending silent retry when the report was stale/equal.
- **2026-07-13** — `restart-and-install` no longer deletes `ready-to-install-update.json` before `quitAndInstall()` (`shouldClearReadyToInstallMarkerBeforeQuitAndInstall`). Root cause: clearing the durable marker before quit/install completed dropped startup restore / Install Now if quit aborted while the package remained on disk; startup clear-stale already removes the marker after a successful install.
- **2026-07-13** — `update-not-available` episode reset no longer clears a pending delayed update check (`shouldClearPendingDelayedCheckOnEpisodeReset`). Root cause: overlapping `checkForUpdates` could emit not-available while a newer transient failure still had a silent retry scheduled; clearing that timer dropped the retry without toasting.
- **2026-07-13** — Superseding an unfired `transient-retry` (e.g. `powerMonitor` resume/unlock via `scheduleDelayedUpdateCheck`) now refunds `flapRetryCount`/`dnsRetryCount` (`refundSupersededTransientRetry`). Root cause: counters were incremented when scheduling the silent retry, but clearing the shared timer left the budget consumed even though the retry never ran.
- **2026-07-13** — Settings `handleUpdateNotAvailable` now skips “You're on the latest version” when `pendingUpdate` is set (same guard as `handleUpdateError`). Root cause: a later check could emit not-available while a downloaded package was still pending, so Settings showed contradictory latest-version copy beside Install Now.
- **2026-07-13** — Startup restore release notes now follow the preferred pending version (`releaseNotesForRestoredUpdate`). Root cause: preferring a newer autoUpdater cache still wrote/sent `fromDisk.releaseNotes` from an older marker.
- **2026-07-13** — `resetUpdateErrorEpisode` now clears `lastHandledUpdaterErrorAt` (via `resetUpdateErrorEpisodeState`). Root cause: episode reset cleared retries/toast but left the dedupe timestamp, so a genuine new failure within 2s of the prior episode was ignored and never toasted/retried.
- **2026-07-13** — Stale `update-downloaded` (downloaded ≤ current) no longer unconditionally clears the ready-to-install disk marker / flag. Root cause: ignoring a non-newer download wiped a newer pending package's marker, so restart lost Install Now even though the download remained valid.
- **2026-07-13** — Document production updater failure path accurately: live decisions stay in `handleAutoUpdaterFailure` (message-agnostic dedupe + refunds); `UpdateRetryController.onFailure` is not called from main so those policies are not regressed.
- **2026-07-12** — Deepen **UpdateRetryController** (decision-only module + tests): production currently mirrors episode lifecycle via `resetEpisode` / `markReadyToInstall`; full `onFailure` cutover deferred until counters/refunds move with it.
- **2026-07-12** — Deepen **Pending-Update Lifetime**: disk policy in `pending-update-disk.ts` (parse/migrate/decide/build); toast store helpers in frontend `pendingUpdateToast.ts`. Clear ownership stays split.
- **2026-07-12** — On startup restore of ready-to-install, also send `update-downloaded` IPC (deferred) so Install Now / Settings reflect the pending update. Settings listens for `update-downloaded` even while closed so the restore event is not missed. Root cause: restore only set the main-process flag.
- **2026-07-12** — Prefer the newer of autoUpdater cache vs disk marker on startup restore. Root cause: `fromUpdater || fromDisk` let a stale/lagging updater version override a newer `ready-to-install-update.json`, so `resolveStartupUpdateReadyAction` cleared the marker and dropped ready-to-install.
- **2026-07-12** — Restore `updateReadyToInstall` on startup from disk marker / updater cache when a newer update is already downloaded. Root cause: flag was process-local only, so post-restart check failures toasted and retried despite Install Now still being valid.
- **2026-07-12** — Initial seamless retry: flap/dns tiers, once-per-episode toast, resume + Win/Mac unlock-screen, Install Now protection, toast-only analytics, living doc. Root cause was treating sleep/wake `ERR_NETWORK_CHANGED` as a hard user-facing failure with no retry.
- **2026-07-12** — Fixed premature retry-budget exhaustion: dedupe was exact-message-only, so one failure reported via `error` event and `downloadPromise`/`checkForUpdates` catch with slightly different strings incremented `flapRetryCount`/`dnsRetryCount` twice. Switched to message-agnostic time-window dedupe (`shouldIgnoreDuplicateUpdaterError`).
