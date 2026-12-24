# AGENTS.md — WalletVibe Development, Android Packaging & Deliverables Guidelines

> Canonical root directory: **`D:\Shk_Gulfam\Projects\Tools\walletvibe`** (flattened from the former `walletpro-react/` subfolder).
> Also follow workspace root [`../../AGENTS.md`](../../AGENTS.md) for cross-project Google Drive sync (`I:\My Drive\Projects\WalletVibe\Docs\`) and `MountZoha` branding standards.

---

## 1. Repository Layout
- **Active Web / PWA / TWA App**: Root of `D:\Shk_Gulfam\Projects\Tools\walletvibe\` (`src/`, `public/`, `netlify/`, `scripts/`, `tests/`, `index.html`, `vite.config.js`, `netlify.toml`, `firestore.rules`).
- **Android TWA Wrapper**: `app/`, `gradle/`, `build.gradle`, `settings.gradle`, `gradle.properties`, `gradlew.bat`, `twa-manifest.json`, `build-android-packages.ps1`.
- **Signed Android Releases (local, gitignored)**: `android-releases/WalletVibe-PlayStore.aab` and `android-releases/WalletVibe-Direct.apk`.
- **Legacy Apps Script Reference**: `appsscript/` (latest preserved snapshot only; do not duplicate across folders).
- **Private Local-Only Data (never commit, never sync to Drive, never put in `deliverables/`)**:
  - `backup, api/` (JSON/CSV DB backups, Gemini API key, archived legacy keystore under `legacy-apk-keystore/`)
  - `appssccriptwebpage/` (personal bank statements & electricity bills)
  - `rzp-key.csv`, `.env.local`, `.firebaserc`, all Android keystores, `android-signing.lineage`, and `keystore.properties`

---

## 2. Automatic Android App Build Protocol (MANDATORY on App Updates)
Whenever **any** feature, bug fix, UI change, or pipeline update is made to the web app:

1. **Bump Web & PWA Versioning**:
   - Increment `CACHE_NAME` in `public/service-worker.js` (e.g. `walletvibe-cache-v14` -> `v15`).
   - Update `version` in `public/version.json` so installed PWAs and TWA shells auto-detect and revalidate immediately.
2. **Bump Android TWA Version**:
   - Increment `appVersionCode` (+1) and `appVersionName` (e.g. `1.0.1` -> `1.0.2`) in `twa-manifest.json` (`appVersion` too).
   - Apply the exact matching `versionCode` and `versionName` in `app/build.gradle`.
3. **Verify Web Build & Regression Tests**:
   - Run `npm run build` and `npm test` (`node --test tests/*.test.mjs`). Fix any failure before packaging.
4. **Automatically Build & Sign Android Packages (`.aab` + `.apk`)**:
   - Run `npm run build:android` (executes `.\build-android-packages.ps1 -SkipWebBuild` if `dist/` is already fresh, or full build otherwise).
   - The script auto-detects JDK 17 and Android SDK (`%LOCALAPPDATA%\Android\Sdk`), builds `bundlePlayRelease assembleDirectRelease`, and signs and verifies both packages. It uses separate local keystores for direct APK signing and Play uploads. The direct APK signs directly with `android-direct.keystore` (v2+v3, **without** `--lineage` so legacy `GET_SIGNATURES` checks never expose the old compromised root key or fall back to the Chrome Custom Tab URL bar).
     - `android-releases/WalletVibe-PlayStore.aab` (Google Play Console — **mandatory `.aab` format; APKs are prohibited on Play Store**)
     - `android-releases/WalletVibe-Direct.apk` (direct sideload/testing APK)
   - If Android build fails due to missing SDK/JDK or offline/loopback environment restrictions, report the exact failure reason clearly and do not claim new packages were built.
5. **Digital Asset Links & Fullscreen TWA**:
   - Keep `public/.well-known/assetlinks.json` live at `https://walletvibe.netlify.app/.well-known/assetlinks.json` with package `app.netlify.walletvibe.twa` and the direct APK signing certificate. For Play builds, use the app signing certificate from Play Console. Keep upload certificates and the exposed legacy certificate out of this allowlist.
   - Keep launch/status/navigation colors synchronized across `index.html`, `public/manifest.json`, `app/src/main/res/raw/web_app_manifest.json`, `twa-manifest.json`, and `app/build.gradle` (`#202b27` charcoal).
6. **Multi-Device Viewport Parity**:
   - Maintain responsive parity across Mobile (320px–480px), Tablets/Foldables (768px–1024px), Laptops/Desktops (1280px+), and ChromeOS.

---

## 3. Strict Code, Security & UX Guidelines
- **Design System**: Warm-neutral surfaces (`--bg-body: #f3f2ee`, `--bg-card: #ffffff`, `--bg-subtle: #f4f5f0`), charcoal headers (`#202b27`–`#2c3b32`), restrained forest-green primary accent (`--accent-600: #286348`), and muted bronze accent (`--ultra-600: #8a5a18`) for Ultra tier. Avoid loud indigo/purple/violet gradients.
- **No Browser Native Dialogs**: Never use `window.alert()`, `window.confirm()`, or `window.prompt()`. Always use `showAlert()`, `showConfirm()`, or `showPrompt()` from `src/components/CustomDialogModal.jsx`.
- **User-Friendly Error Messages**: Wrap raw exceptions with `formatUserFriendlyError()` from `src/utils/userFriendlyError.js`.
- **Offline-First Snapshot Syncing**: Always write data mutations to UID-scoped `saveSnapshot('bank'|'expenses'|'lending', ...)` alongside Firestore `writeBatch` operations.
- **Deterministic Duplicate Scanner**: Enforce 5-step verification (Amount, DR/CR, Date <= 1d, 12-digit UPI RRN match, Merchant token match).
- **No Autonomous Git Pushes**: **NEVER** execute `git push`. Staging, committing, and pushing are handled by the user manually.

---

## 4. Standardized Office Deliverables Output (`deliverables/`)
- **Single Canonical Location (Zero Duplication)**: Place shareable project PDFs, architecture matrices, cost estimates, deployment guides, and standalone HTML summaries **only** inside `deliverables/Reports/` or `deliverables/Guides/` (except `public/WalletVibe_Pro_Features.pdf`, which is directly linked by the React UI and stays canonically in `public/`).
- **Strictly Exclude from `deliverables/` and Google Drive**:
  - `.apk`, `.aab`, `.keystore`, `.jks`, `.idsig`, `android-releases/`, `app/`, `gradle/`, `appsscript/`
  - Secrets, keys, backups, and personal documents (`rzp-key.csv`, `backup, api/`, `.env*`, `.firebaserc`, `appssccriptwebpage/`)
- **Size & Git Rules**: Flag any file `> 25 MB` before syncing to Google Drive. Keep `deliverables/` local and gitignored.
