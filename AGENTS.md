# AGENTS.md — ColorTxt

## Quick start

```bash
npm ci              # clean install from the lockfile, including rebuild + patches
npm run dev         # electron-vite dev
npm run typecheck   # vue-tsc --noEmit
npm test            # node:test, explicit list in package.json
npm run test:window # isolated Electron window, no dist required
npx electron-vite build
npm run test:app:fast # uses the current dist
npm run test:app      # full application smoke suite
```

## Verification

- `npm run lint` is a placeholder echo only.
- Unit tests use Node 22.22.2 with type stripping and module mocks. Add new unit test entry points to the explicit list.
- Test files are excluded from `tsconfig.json`, so they are **not** type-checked.
- Set `COLORTXT_PATCH_STRICT=1` for CI-equivalent renderer builds. Rebuild after source changes. Use `npx electron-vite build` for smoke tests. The separate `npm run build` packaging command prunes installed dependencies.
- Check runs on pushes, pull requests and manual dispatch. Default-branch and manual runs include the offline prototype, native ABI check and full smoke suite. Other refs use fast smoke. Release jobs separately run type checking and unit tests.

### Restricted environments

- Clear `ELECTRON_RUN_AS_NODE` for GUI launches. The window test uses an isolated OS temporary userData directory and compiles inside the checkout. The app suite uses `.app-smoke-tmp/`. Cleanup failures must fail the test.
- If esbuild cannot remove a temporary file on Windows, set TEMP, TMP and TMPDIR for that process to a dedicated writable directory in the workspace. If a managed runner blocks bulk cleanup, use an approved disposable directory or isolated runner. Keep deletion safeguards enabled.
- The Linux Check workflow scopes `ELECTRON_DISABLE_SANDBOX` to Electron test commands under Xvfb. Keep this variable out of global settings, build steps and application launches. Use synthetic inputs in these probes.

## Architecture

- **Electron + Vue 3 + Monaco Editor**, built with `electron-vite`.
- Three entrypoints configured in `electron.vite.config.ts`:
  - `src/main/index.ts` — main process (ESM, bundled by rollup)
  - `src/preload/index.ts` — preload (CJS, exposes `window.colorTxt` via `contextBridge`)
  - `src/renderer/` — Vue app + Monaco reader
- `vite.config.ts` is a **placeholder for editor tooling only**; the real config is `electron.vite.config.ts`.
- Shared code lives in `src/shared/` (aliased as `@shared/`).

## Build pipeline

```
electron-vite build
  → electron-rebuild -f -w better-sqlite3,opencc
  → node scripts/prune-pack-deps.mjs
  → electron-builder
```

- After pruning, restore with `npm ci`.
- `asarUnpack` includes: `better-sqlite3`, `sqlite-vec*`, `onnxruntime-node/bin`, `@node-rs/jieba*`, `opencc`.

## CSP

Set in `src/renderer/index.html`. Allows `unsafe-eval` (needed for text replace `@js:`), inline styles, external images/media, and localhost WS. Do not weaken further.

## CI release

GitHub Actions on `v*` tags. Tag must match `v{package.json.version}`. Multi-arch parallel builds (5 jobs) merged into one GitHub Release. Run `npm version patch|minor|major` to bump and tag.

## Notable quirks

- Node.js 22.22.2 required (`.node-version`).
- `opencc` is external in rollup and loaded at runtime via `createRequire` — do NOT bundle it.
- `scripts/prune-pack-deps.mjs` modifies `node_modules` in-place before electron-builder. Supports `--platform` / `--arch` for cross-compilation.
- `scripts/patch-*.mjs` run in `postinstall` and must not be skipped.
- The Monaco source patches in `electron.vite.config.ts` match by exact string anchors. On a Monaco upgrade they warn (`COLORTXT_PATCH_STRICT=1` turns the warning into a build error) — re-check the anchors instead of ignoring the warning.
- IPC in the main process goes through `src/main/ipcSenderGuard.ts`: only the main frame of webContents registered via `trustRendererWebContents()` can call `ipcMain` handlers. Register every new app window right after `new BrowserWindow(...)`; never register windows/BrowserViews that load third-party content (book-source WebViews, login verification pages).
