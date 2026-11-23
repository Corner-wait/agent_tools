---
name: codex-dream-skin
description: >-
  Install, patch, launch, verify, or restore Corner-wait's customized Windows fork
  of Codex Dream Skin (based on Fei-Away/Codex-Dream-Skin v1.5.21, MIT). Fixes
  Codex 26.1111 project dropdown overlap, Codex 26.1117 titlebar selector &
  8px top seam bugs, widens the conversation column by 50%, and adds a
  draggable floating readability control widget without modifying WindowsApps
  or app.asar.
---

# Codex Dream Skin (Corner-wait Fork)

> **Upstream Attribution**: Secondary customization (`二开`) based on **[Fei-Away/Codex-Dream-Skin](https://github.com/Fei-Away/Codex-Dream-Skin)** (`v1.5.21`, MIT License). All core CDP injection, Windows Store package validation, Safe CSS validation, and installer architecture belong to the upstream project.

Apply a reversible renderer skin through Chromium DevTools Protocol (CDP) while launching the official Microsoft Store-installed Codex desktop app (`OpenAI.Codex`). Never replace or take ownership of files under `WindowsApps` or modify `app.asar`.

## What This Fork Changes Over Upstream v1.5.21

1. **`assets/dream-skin.css`**:
   - **Independent conversation readability layer**: Adds `@layer dreamskin-accessibility` background/blur variables (`--ds-message-alpha`, `--ds-message-filter`) for message containers without altering the composer surface.
   - **50% wider conversation column**: Widens `.thread-scroll-container` (`--thread-content-responsive-max-width` & `--thread-content-max-width`) from `48rem` to `72rem`.
   - **Composer selector compatibility**: Updates composer internal body selectors to `:is([data-composer-body], [class*="_ComposerLayoutBody_"])`.
   - **Bug fix (Codex 26.1111 dropdown overlap)**: Feeds `--app-menu-item-height` on `[data-slot="popover-content"] [role="option"]` so project-picker items do not collapse to 10px and overlap.
   - **Bug fix (Codex 26.1117 top seam & corner notch)**: Extends open left sidebar background upward by `--app-shell-titlebar-height` (`8px`) and squares the meeting top-left corner of the main surface.
2. **`assets/renderer-inject.js`**:
   - **Floating readability widget**: Injects an isolated Shadow DOM widget (`#codex-dream-skin-readability`, "正文背景") with a 0–100% frosted opacity slider, drag positioning (`Alt+Arrow` keyboard support), reset button, and `localStorage` persistence (`codex-dream-skin:readability:v1`).
   - **Bug fix (Codex 26.1117 L1 rollback)**: Updates embedded `SELECTOR_CONTRACT` `header-tint` selector to include `[data-app-shell-titlebar]` and `[data-pip-obstacle="app-shell-header"]` so L1 structure verification passes instead of failing and rolling back to native Codex.
3. **`assets/selectors.json`**:
   - Synchronized `header-tint` L1 selector with `[data-app-shell-titlebar]` and `[data-pip-obstacle="app-shell-header"]`.
4. **Source distribution packaging**:
   - Excludes oversized binaries (`DreamSkin.ThemeManager.exe` ~155 MB and `node.exe` ~83 MB) to respect GitHub's 100 MB file limit; `scripts/common-windows.ps1` and `scripts/tray-dream-skin.ps1` treat `DreamSkin.ThemeManager.exe` as optional when running from source, and `scripts/apply-patches.ps1` patches an existing official install cleanly.

## Prerequisites

- **Windows 10/11** with the official **Microsoft Store `OpenAI.Codex`** app installed (launched once and closed).
- **Warn the user before running**: Launching/restoring restarts Codex and unsaved in-app state may be lost. Ask them to save/close Codex first.
- If using **Path B (Source mode without official Setup.exe)**, **Node.js 22+** must be installed on `PATH`.

## Workflow

### Path A (Recommended): Official Setup + Corner-wait Patches (keeps ThemeManager GUI)

1. Check whether `%LOCALAPPDATA%\CodexDreamSkin\engine\assets` already exists:
   ```powershell
   Test-Path (Join-Path $env:LOCALAPPDATA 'CodexDreamSkin\engine\assets')
   ```
2. If **false**, install upstream **Codex Dream Skin v1.5.21** first by downloading `CodexDreamSkin-Setup-v1.5.21.exe` from `https://github.com/Fei-Away/Codex-Dream-Skin/releases/tag/v1.5.21` and running the installer (having closed Codex first).
3. Close Codex and exit the Dream Skin tray if running, then apply Corner-wait's patches from this skill directory:
   ```powershell
   powershell -ExecutionPolicy Bypass -File scripts\apply-patches.ps1
   ```
   (Optionally pass `-InstallDir "<path-to-CodexDreamSkin-install-folder>"` if you also want to patch the installer's `payload\assets` directory so future bootstrap repairs keep the patches.)
4. Start Codex Dream Skin from the Start Menu / Desktop shortcut (or run `%LOCALAPPDATA%\CodexDreamSkin\engine\scripts\start-dream-skin.ps1 -RestartExisting`).

### Path B: Pure Source Mode (CLI & Tray, requires Node.js 22+)

1. Close Codex completely and ensure `node -v` reports v22+.
2. From this skill directory, install the runtime engine and shortcuts:
   ```powershell
   powershell -ExecutionPolicy Bypass -File scripts\install-dream-skin.ps1
   ```
3. Launch themed Codex:
   ```powershell
   powershell -ExecutionPolicy Bypass -File scripts\start-dream-skin.ps1
   ```
   (Add `-RestartExisting` if Codex is running.)

## Verify

Run syntax checks and verify the live themed session:

```powershell
node --check assets\renderer-inject.js
node --check scripts\injector.mjs
powershell -NoProfile -File scripts\verify-dream-skin.ps1
```

Expect L1 structure verification to pass (`level=L1`, `missingL1=[]`), the continuous wallpaper applied, and the floating readability button visible in the top-right corner of Codex.

## Rollback / Restore

- **Revert only Corner-wait's 3 patched files back to upstream**:
  ```powershell
  powershell -ExecutionPolicy Bypass -File scripts\apply-patches.ps1 -Restore
  ```
- **Temporarily restore native Codex UI (close CDP debug session & relaunch normally)**:
  ```powershell
  powershell -NoProfile -File "$env:LOCALAPPDATA\CodexDreamSkin\engine\scripts\restore-dream-skin.ps1" -RestoreBaseTheme
  ```
- Add `-Uninstall` to remove shortcuts.

## Guardrails

- Never modify, replace, or take ownership of `WindowsApps` or `app.asar`.
- CDP binds to loopback `127.0.0.1` only; warn the user not to run untrusted local software while a themed CDP session is active.
- Keep `config.toml` strict UTF-8 (handled by `scripts/config-utf8.ps1`).
- Never bypass `common-windows.ps1` Store-package identity checks or Node Authenticode validation.
