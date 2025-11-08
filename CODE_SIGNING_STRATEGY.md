# Code Signing Strategy for DataHopper Desktop

## Overview

We use an **environment variable-based approach** that automatically handles both unsigned (dev/test) and signed (production) builds without requiring manual `package.json` updates.

## How It Works

### Core Principle

- **`package.json`**: Always has `"identity": null`
- **Dev builds**: No CSC_* environment variables set → unsigned builds
- **Production builds**: CSC_* environment variables set with secrets → signed builds
- **`electron-builder`**: Automatically uses env vars when present, overriding the null value

### Current Configuration

**`desktop/package.json`:**
```json
{
  "build": {
    "mac": {
      "identity": null  // ← Fallback: no signing
    },
    "win": {
      "target": ["nsis"]  // ← No signing config
    }
  }
}
```

**`.github/workflows/deploy-dev.yml`:**
```yaml
- name: Build desktop (main/preload)
  env:
    GA4_DEV_ID: ""
    DH_CHANNEL: ${{ env.DH_CHANNEL }}
    DESKTOP_API_URL: ${{ vars.DESKTOP_API_URL }}
    # NO CSC_* variables → uses identity: null from package.json
  run: npm run build

- name: Publish installers to GitHub Releases
  env:
    GA4_DEV_ID: ""
    DH_CHANNEL: ${{ env.DH_CHANNEL }}
    # NO CSC_* variables → unsigned builds
  run: npm run release:publish
```

**`desktop/src/main.ts`:**
```typescript
// Runtime: disable signature validation for alpha/beta updates
if (channel === "alpha" || channel === "beta") {
  process.env.ELECTRON_UPDATER_ALLOW_UNSIGNED = "1";
  log.warn("⚠️ Code signature validation disabled for", channel, "channel");
}
```

## For Different Environments

### Dev/Test Builds (Current - Alpha/Beta)

**Configuration:**
- `package.json`: `"identity": null` ✅
- Workflow: No CSC_* env vars ✅
- Runtime: `ELECTRON_UPDATER_ALLOW_UNSIGNED=1` ✅

**Result:**
- Builds are **unsigned**
- Updates work without code signing
- No Apple Developer account needed
- Perfect for internal testing

### Production Builds (Future - Latest)

**When you're ready for production, create `.github/workflows/deploy-prod.yml`:**

```yaml
name: Deploy PROD

on:
  workflow_dispatch:
    inputs:
      desktop_channel:
        type: choice
        options: [latest]
        default: latest

jobs:
  desktop-build:
    strategy:
      matrix:
        os: [macos-latest, windows-latest, ubuntu-latest]
    
    steps:
      # ... checkout, setup node, etc ...

      - name: Build desktop (main/preload)
        working-directory: ./desktop
        env:
          DH_CHANNEL: latest
          DESKTOP_API_URL: ${{ vars.PRODUCTION_API_URL }}
          # Code signing environment variables
          CSC_IDENTITY_NAME: ${{ secrets.APPLE_DEVELOPER_ID }}
          CSC_LINK: ${{ secrets.APPLE_CERTIFICATE_BASE64 }}
          CSC_KEY_PASSWORD: ${{ secrets.APPLE_CERT_PASSWORD }}
        run: npm run build

      - name: Publish installers (macOS)
        if: matrix.os == 'macos-latest'
        working-directory: ./desktop
        env:
          DH_CHANNEL: latest
          CSC_IDENTITY_NAME: ${{ secrets.APPLE_DEVELOPER_ID }}
          CSC_LINK: ${{ secrets.APPLE_CERTIFICATE_BASE64 }}
          CSC_KEY_PASSWORD: ${{ secrets.APPLE_CERT_PASSWORD }}
          APPLE_ID: ${{ secrets.APPLE_ID }}
          APPLE_APP_SPECIFIC_PASSWORD: ${{ secrets.APPLE_APP_PASSWORD }}
          APPLE_TEAM_ID: ${{ secrets.APPLE_TEAM_ID }}
        run: npm run release:publish -- --mac dmg zip --x64 --arm64

      - name: Publish installers (Windows)
        if: matrix.os == 'windows-latest'
        working-directory: ./desktop
        env:
          DH_CHANNEL: latest
          WIN_CSC_LINK: ${{ secrets.WINDOWS_CERTIFICATE }}
          WIN_CSC_KEY_PASSWORD: ${{ secrets.WINDOWS_CERT_PASSWORD }}
        run: npm run release:publish
```

**GitHub Secrets to Add (when ready for production):**

| Secret Name | Description | How to Get |
|-------------|-------------|------------|
| `APPLE_DEVELOPER_ID` | "Developer ID Application: Your Name (TEAM_ID)" | Apple Developer Portal |
| `APPLE_CERTIFICATE_BASE64` | Base64-encoded .p12 file | `base64 -i certificate.p12 \| pbcopy` |
| `APPLE_CERT_PASSWORD` | Certificate password | Set when exporting cert |
| `APPLE_ID` | Your Apple ID email | developer.apple.com |
| `APPLE_APP_PASSWORD` | App-specific password | appleid.apple.com |
| `APPLE_TEAM_ID` | 10-character team ID | Apple Developer Portal |
| `WINDOWS_CERTIFICATE` | Base64-encoded .pfx file | From code signing provider |
| `WINDOWS_CERT_PASSWORD` | Certificate password | From code signing provider |

**Result:**
- Builds are **signed** with proper Apple/Windows certificates
- Users don't see security warnings
- Updates work seamlessly
- Ready for public distribution

## How electron-builder Handles This

When `electron-builder` runs:

1. **Checks for CSC_* environment variables first**
2. If found: Uses those values (overrides package.json)
3. If not found: Falls back to package.json value (`identity: null`)
4. If `identity: null`: Skips code signing entirely

This means:
- **Same `package.json` works for both dev and production**
- **No manual updates needed**
- **Signing controlled by workflow secrets**

## Runtime Update Validation

The app's runtime behavior also adapts:

```typescript
function wireAutoUpdate(channel: "alpha" | "beta" | "latest") {
  if (channel === "alpha" || channel === "beta") {
    // Dev/test: Allow unsigned updates
    process.env.ELECTRON_UPDATER_ALLOW_UNSIGNED = "1";
  } else {
    // Production: Require signed updates
    // (ELECTRON_UPDATER_ALLOW_UNSIGNED not set)
  }
}
```

**Result:**
- Alpha/beta: Accept unsigned updates ✅
- Latest (production): Require signed updates ✅

## Benefits of This Approach

✅ **No manual package.json updates** - same file on all branches  
✅ **Automatic** - controlled by workflow secrets  
✅ **Secure** - secrets never in code  
✅ **Flexible** - easy to test signing without deploying  
✅ **Simple** - one source of truth (package.json), overridden when needed  

## Testing Code Signing Locally

If you want to test signed builds locally:

```bash
# Export environment variables
export CSC_IDENTITY_NAME="Developer ID Application: Your Name (TEAM_ID)"
export CSC_LINK="/path/to/certificate.p12"
export CSC_KEY_PASSWORD="your-password"

# Build
cd desktop
npm run build
npm run release:publish
```

The app will be signed using your local certificate.

## Current Status

✅ **Dev/test builds**: Fully configured and working  
✅ **Auto-updates**: Working with unsigned builds  
⏳ **Production builds**: Ready to implement when needed  

## Next Steps (When Ready for Production)

1. **Get Apple Developer Account** ($99/year)
2. **Get Windows Code Signing Certificate** (optional, from providers like DigiCert)
3. **Create certificates and export as .p12/.pfx**
4. **Add secrets to GitHub** (Settings → Secrets → Actions)
5. **Create `.github/workflows/deploy-prod.yml`** (use template above)
6. **Update `desktop/src/main.ts`** to not set `ELECTRON_UPDATER_ALLOW_UNSIGNED` for `latest` channel (already done)
7. **Test production workflow** on a release branch first

## Troubleshooting

**Build fails with "CSC_LINK not a file":**
- Don't set CSC_* env vars to empty strings `""`
- Either set them with actual values, or don't set them at all

**Updates fail with "code signature validation error":**
- Check that `ELECTRON_UPDATER_ALLOW_UNSIGNED=1` is set for alpha/beta
- For production, ensure builds are properly signed

**macOS says "app is damaged":**
- App is unsigned (expected for dev builds)
- Run: `xattr -dr com.apple.quarantine /Applications/DataHopper.app`

## Documentation

- [electron-builder Code Signing](https://www.electron.build/code-signing)
- [electron-updater Configuration](https://www.electron.build/auto-update)
- [Apple Notarization Guide](https://developer.apple.com/documentation/security/notarizing_macos_software_before_distribution)

