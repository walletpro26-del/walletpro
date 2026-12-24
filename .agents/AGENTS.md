# WalletVibe — Agent Rules Pointer

The single canonical guidelines file for this repository lives at the project root: **[../AGENTS.md](../AGENTS.md)**.

Follow every rule in `../AGENTS.md`, especially:
1. **Automatic Android App Build Protocol**: On every web/UI/feature update, bump `public/service-worker.js`, `public/version.json`, `twa-manifest.json`, and `app/build.gradle`, run `npm run build` + `npm test`, and automatically run `npm run build:android` to output fresh signed `android-releases/WalletVibe-PlayStore.aab` and `android-releases/WalletVibe-Direct.apk`.
2. **Design System**: Warm neutrals, charcoal `#202b27` headers, forest-green `#286348` primary accent, muted bronze `#8a5a18` for Ultra.
3. **No Native Dialogs**: Use `showAlert()`, `showConfirm()`, `showPrompt()` from `src/components/CustomDialogModal.jsx`.
4. **No Autonomous Git Pushes**: Never run `git push`.
5. **Deliverables & Privacy**: Write shareable reports/guides only to `deliverables/Reports/` or `deliverables/Guides/` (keep only UI-linked `public/WalletVibe_Pro_Features.pdf` in `public/`), never commit or sync secrets/backups/keystores/personal statements.
