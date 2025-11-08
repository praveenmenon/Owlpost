# Desktop Auto-Update Implementation Summary

## Overview

Implemented backend-proxied desktop auto-updates to eliminate 404 errors when checking GitHub private releases. The desktop app now uses your backend API as an update proxy instead of directly accessing GitHub.

## What Was Changed

### Backend (Go)

**File: `backend/internal/httpapi/releases.go`**
- Added `getDesktopUpdateManifest()` - Returns electron-updater compatible YAML
  - Endpoint: `/api/desktop-updates/:channel/latest.yml` (and `-mac.yml`, `-linux.yml`)
  - Maps channels: `alpha` → `-dev` releases, `beta` → `-test`, `latest` → production
  - Generates YAML with version, releaseDate, download path, and file size
  
- Added `downloadDesktopAsset()` - Redirects to GitHub S3 signed URLs
  - Endpoint: `/api/desktop-updates/download/:filename`
  - Authenticates to GitHub with `GH_TOKEN`
  - Returns 302 redirect to signed S3 URL (no bandwidth used by backend)

**File: `backend/internal/httpapi/router.go`**
- Wired new endpoints:
  ```go
  apiGroup.GET("/desktop-updates/:channel/latest.yml", api.getDesktopUpdateManifest)
  apiGroup.GET("/desktop-updates/:channel/latest-mac.yml", api.getDesktopUpdateManifest)
  apiGroup.GET("/desktop-updates/:channel/latest-linux.yml", api.getDesktopUpdateManifest)
  apiGroup.GET("/desktop-updates/download/:filename", api.downloadDesktopAsset)
  ```

### Desktop App (Electron)

**File: `desktop/package.json`**
- Changed from GitHub provider to Generic provider:
  ```json
  "publish": {
    "provider": "generic",
    "url": "${DESKTOP_UPDATE_URL}"
  }
  ```
- Placeholder `${DESKTOP_UPDATE_URL}` replaced at build time

**File: `desktop/scripts/inject-env.js`**
- Added `DESKTOP_UPDATE_URL` injection logic
- Replaces placeholders in:
  - Compiled TypeScript files (`dist/*.js`)
  - `package.json` before electron-builder runs

**File: `desktop/src/main.ts`**
- Removed `GH_TOKEN` requirement check
- Auto-update check now runs unless in development mode
- Backend handles all GitHub authentication

### CI/CD Workflows

**Files: `.github/workflows/deploy-dev.yml`, `deploy-test.yml`**
- Added `DESKTOP_UPDATE_URL` environment variable to desktop build steps
- Variable must be set in GitHub Actions repository variables:
  - Dev: `https://dh-api-dev.run.app/api/desktop-updates/alpha`
  - Test: `https://dh-api-test.run.app/api/desktop-updates/beta`
  - Prod: `https://dh-api-prod.run.app/api/desktop-updates/latest`

## How It Works Now

### Update Check Flow

1. **Desktop app starts** → waits 5 seconds
2. **electron-updater checks**: `GET https://dh-api-dev.run.app/api/desktop-updates/alpha/latest-mac.yml`
3. **Backend authenticates** to GitHub with `GH_TOKEN` → fetches latest release
4. **Backend returns YAML**:
   ```yaml
   version: 0.1.25-dev
   releaseDate: 2025-10-29T00:00:00.000Z
   path: /api/desktop-updates/download/DataHopper-0.1.25-dev-arm64.dmg
   size: 387654321
   ```
5. **electron-updater compares** `0.1.25-dev` vs current `0.1.24-dev`
6. **If newer** → shows "Update Available" banner, starts background download

### Download Flow

1. **Desktop downloads**: `GET https://dh-api-dev.run.app/api/desktop-updates/download/DataHopper-0.1.25-dev-arm64.dmg`
2. **Backend fetches** asset ID from GitHub API
3. **Backend requests** download from GitHub → gets redirect to S3
4. **Backend responds** with `302` redirect to signed S3 URL
5. **Desktop downloads** directly from `https://github-production-release-asset-xxx.s3.amazonaws.com/...`
6. **Backend uses minimal bandwidth** (only the redirect)

### Installation

1. User sees "Update Ready: v0.1.25-dev" banner
2. User clicks **"Restart & Install"**
3. App quits → installs update → relaunches with new version

## No More 404 Errors!

- Old problem: Desktop app → GitHub (401/404, requires auth)
- New solution: Desktop app → Backend (200, backend has token) → GitHub S3

## Configuration Required

### Backend (Cloud Run)

Environment variables already set:
- `GH_TOKEN` or `GITHUB_TOKEN` - GitHub personal access token
- `GITHUB_OWNER=praveenmenon`
- `GITHUB_REPO=Datahopper`
- `DEPLOY_ENV=dev` (or `test`, `prod`)

### GitHub Actions

**No new variables needed!** The implementation reuses existing CI/CD variables:

- `DESKTOP_API_URL` (already configured) - e.g., `https://dh-api-dev.run.app`
- `DH_CHANNEL` (already set in workflow) - `alpha`, `beta`, or `latest`

The update URL is automatically derived: `${DESKTOP_API_URL}/api/desktop-updates/${DH_CHANNEL}`

**Examples:**
- Dev: `https://dh-api-dev.run.app` + `alpha` → `https://dh-api-dev.run.app/api/desktop-updates/alpha`
- Test: `https://dh-api-test.run.app` + `beta` → `https://dh-api-test.run.app/api/desktop-updates/beta`

## Testing

### Test Backend Endpoint

```bash
# Check if backend returns update manifest
curl https://dh-api-dev.run.app/api/desktop-updates/alpha/latest-mac.yml

# Expected response (YAML):
# version: 0.1.24-dev
# releaseDate: 2025-10-29T00:00:00.000Z
# path: /api/desktop-updates/download/DataHopper-0.1.24-dev-arm64.dmg
# size: 387654321
```

### Test Download Redirect

```bash
# Check if download redirects to GitHub S3
curl -I https://dh-api-dev.run.app/api/desktop-updates/download/DataHopper-0.1.24-dev-arm64.dmg

# Expected: HTTP 302 with Location header pointing to S3
```

### Test Desktop App

1. Build desktop app with new code
2. Install and run
3. Check logs (Help → Toggle Developer Tools → Console)
4. Should see: "Starting auto-update check..."
5. Should NOT see 404 errors

## Rollout Plan

1. ✅ **Deploy backend** with new endpoints
2. ✅ **No new CI/CD variables needed** (reuses existing `DESKTOP_API_URL` + `DH_CHANNEL`)
3. ⏳ **Build new desktop release** with generic provider
4. ⏳ **Test update flow** from old version → new version
5. ⏳ **Publish release** (draft → published)

## Bandwidth Impact

- **Before**: Desktop app → GitHub (404, no download)
- **After**: 
  - Desktop → Backend: ~1-2 KB YAML file
  - Desktop → GitHub S3: 400-800 MB installer (direct, no backend bandwidth)
  - **Backend only serves metadata**, not the actual installers

## Security

- ✅ No GitHub token in desktop app
- ✅ Backend securely stores `GH_TOKEN`
- ✅ Desktop only talks to your backend API
- ✅ Downloads use GitHub's signed S3 URLs (temporary, expire in ~5 mins)

## Recent Updates

### Code Signing Validation (2025-11-02)

**Problem**: macOS auto-updates failed with error:
```
Code signature at URL did not pass validation: 
code has no resources but signature indicates they must be present
```

**Cause**: GitHub Actions builds use ad-hoc signatures (no Apple Developer certificate), which macOS rejects during auto-update validation.

**Solution**: Disabled code signature validation for alpha/beta channels:
- Set `ELECTRON_UPDATER_ALLOW_UNSIGNED=1` for alpha and beta
- Production (latest) channel still requires proper code signing
- Allows dev/test builds to auto-update without Apple certificates

**File Changed**: `desktop/src/main.ts`
```typescript
if (channel === "alpha" || channel === "beta") {
  process.env.ELECTRON_UPDATER_ALLOW_UNSIGNED = "1";
  log.warn("⚠️  Code signature validation disabled for", channel, "channel (dev/test mode)");
}
```

### Stale Update Notifications (2025-11-02)

**Problem**: App showed "Update Ready" notifications even when user already had that version installed (e.g., manually installed while update was pending).

**Solution**: Added version comparison in `update-downloaded` handler:
- Compares downloaded version with currently installed version
- Skips notification if versions match
- Clears cached update state on app startup if stale
- Prevents confusing "install update you already have" prompts

**File Changed**: `desktop/src/main.ts`

### Manifest Format & ZIP Support (2025-11-02)

**Problem**: 
1. electron-updater's generic provider expects simplified YAML (not full electron-builder format)
2. macOS auto-updates require `.zip` files, not `.dmg` (DMG is for manual installation only)
3. Missing SHA512 checksums caused update verification failures

**Solution**:
1. **Backend now fetches actual `latest-mac.yml`** from GitHub release assets using authenticated API
2. **Parses and simplifies manifest** for generic provider compatibility
3. **Prioritizes ZIP files** for macOS: arm64 .zip > x64 .zip > arm64 .dmg > x64 .dmg
4. **Rewrites paths** to point to backend proxy: `/api/desktop-updates/{channel}/download/{filename}`
5. **Preserves SHA512 checksums** from original manifest for security

**Files Changed**: 
- `backend/internal/httpapi/releases.go` - Manifest fetching and simplification
- `desktop/package.json` - Added `"zip"` to macOS build targets
- `.github/workflows/deploy-dev.yml` - Publish both DMG and ZIP for macOS

**CI/CD Update**:
```yaml
run: npm run release:publish -- --mac dmg zip --x64 --arm64
```

### Periodic Update Checks (Not Yet Implemented)

**Current Behavior**: App only checks for updates once at startup (5 seconds after launch).

**Limitation**: If app is running when a new release is published, user won't see the update until they restart.

**Planned Enhancement**: Add periodic checks every 4-6 hours while app is running (similar to VSCode, Cursor, Slack).

## Future Enhancements

- ✅ ~~Add SHA512 checksums for verification~~ (Implemented)
- ✅ ~~Support multiple channels (alpha/beta/latest)~~ (Implemented)
- ⏳ Periodic update checks (every 4 hours while running)
- ⏳ Add release notes to YAML (from GitHub release body)
- ⏳ Proper Apple code signing for production (latest) channel
- ⏳ "Check for Updates" menu item in Help menu
- ⏳ Update notification badges/indicators

