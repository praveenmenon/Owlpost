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
  participant EU as electronUpdater
  participant UI as UpdateNotification

  OS->>Main: resume or unlock-screen
  Main->>Main: delay 3s (deduped timer)
  Main->>EU: checkForUpdates
  EU-->>Main: error ERR_NETWORK_CHANGED
  Main->>Main: classify flap or dns or permanent
  alt flap or dns with retries left
    Main->>Main: silent backoff retry
    Note over Main,UI: No update-error IPC
  else exhausted or permanent
    Main->>UI: canned update-error (once per episode)
  end
  EU-->>Main: update-downloaded
  Main->>UI: update-downloaded / Install Now
```

1. `triggerUpdateCheckDebounced` → `autoUpdater.checkForUpdates()` (+ `downloadPromise.catch`).
2. Failures go through `handleAutoUpdaterFailure` → `classifyUpdateNetworkError`.
3. Transient tiers schedule a **deduped** delayed recheck; permanent / exhausted emit a **canned** `update-error` (once per offline episode).
4. If `updateReadyToInstall`, never toast errors (protect Install Now).
5. Renderer also ignores error UI while state is already `downloaded`.

## Error tiers

| Tier | Examples | Retries | Delays |
|------|----------|---------|--------|
| `flap` | `ERR_NETWORK_CHANGED`, `ERR_NETWORK_IO_SUSPENDED`, `ERR_CONNECTION_RESET`, `ETIMEDOUT`, … | 3 | 2s, 5s, 15s |
| `dns` | `ERR_NAME_NOT_RESOLVED`, `ENOTFOUND`, `ECONNREFUSED` | 1 | 3s |
| `permanent` | signature / 404 / unknown | 0 | — |

Classifier: [`update-network-errors.ts`](./update-network-errors.ts).

## Toast and analytics policy

- **Once per offline episode:** after a toast is shown, suppress further automatic `update-error` IPC until a check succeeds (`update-available` / `update-not-available` / `update-downloaded`) or the user manually checks (Try Again / Settings / menu).
- **Canned UI strings** (chosen in main):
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

Resume and unlock share one delayed-check timer with transient retries so they do not stack storms. Resume/unlock checks **bypass** the 30s debounce after the 3s delay (otherwise a failed pre-sleep check would stamp the debounce clock and the post-wake check would be skipped). No focus-based recheck; no Linux D-Bus lock listener.

Retry always means **`checkForUpdates()` again** — not a separate `downloadUpdate()` / byte-range resume.

## Key files

| File | Role |
|------|------|
| [`update-network-errors.ts`](./update-network-errors.ts) | Classify tier, delays, canned copy |
| [`main.ts`](./main.ts) | `handleAutoUpdaterFailure`, resume/unlock, debounce, IPC |
| [`../../frontend/src/components/UpdateNotification.tsx`](../../frontend/src/components/UpdateNotification.tsx) | Bottom toast; protect Install Now |
| [`../../frontend/src/components/SettingsModal.tsx`](../../frontend/src/components/SettingsModal.tsx) | Settings error copy; ignore error if pending update |
| [`../scripts/update-network-errors.test.js`](../scripts/update-network-errors.test.js) | Unit tests for classifier |

## Manual verification

| Scenario | Expected |
|----------|----------|
| Sleep mid-check / mid-download, wake | No raw error toast; update proceeds or Install Now |
| Airplane mode until retries exhaust | One network canned toast; Try Again works when online |
| Install ready + later check fails | Install Now stays |
| Manual Check for Updates | Works; resets episode |

## Changelog / decision log

- **2026-07-12** — Initial seamless retry: flap/dns tiers, once-per-episode toast, resume + Win/Mac unlock-screen, Install Now protection, toast-only analytics, living doc. Root cause was treating sleep/wake `ERR_NETWORK_CHANGED` as a hard user-facing failure with no retry.
