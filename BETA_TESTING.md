# Dev2Share Private Beta Testing Guide (`0.1.0-beta.1`)

## Goal
Validate installation, activation, workspace scanning, media capture, draft persistence, and cross-platform stability with 5–10 developers across Windows, macOS, and Linux before `1.0.0` release.

## Prerequisites
- Visual Studio Code `>= 1.95.0` and/or Google Antigravity IDE `>= 1.107.0`
- Local VSIX package: `apps/extension/dev2share-0.1.0.vsix`
- Optional: Google Chrome or Microsoft Edge (for automated website/extension walkthrough capture)

## Beta Test Checklist
1. **Fresh Install**: Install the `.vsix` via CLI or `Extensions: Install from VSIX...`, then reload window.
2. **Sidebar & Dashboard**: Click the Dev2Share icon in the Activity Bar and confirm the dashboard opens without console/activation errors.
3. **Project Analysis**: Click **Analyse Project** on a real repository and verify progress percentage, tech stack, and Media Gallery results.
4. **Post Generation & Selection**: Generate a LinkedIn draft, toggle between **Photos** and **Video** (mutually exclusive), and edit the preview text.
5. **Persistence Across Restart**: Close and reopen the IDE; confirm drafts and settings persist.
6. **LinkedIn OAuth & Publishing** *(if authorized)*: Test sign-in, disconnect, and draft/preview approval gates.
7. **Uninstall & Reinstall**: Uninstall the extension, reinstall the `.vsix`, and verify clean activation.

## Feedback Template
- **OS & Version**: (e.g., Windows 11 24H2 / macOS 15 / Ubuntu 24.04)
- **IDE & Version**: (e.g., VS Code 1.96.4 / Antigravity IDE 1.107.0)
- **Installation Method**: VSIX / Marketplace
- **Steps Tested & Results**:
  - Install & Activation: Pass / Fail
  - Sidebar & Webview UI: Pass / Fail
  - Project Analysis & Media Capture: Pass / Fail
  - Draft Persistence Across Restart: Pass / Fail
  - OAuth / Publishing (if tested): Pass / Fail / Blocked
- **Issues, Logs, or Suggestions**: (attach Output → Dev2LinkedIn logs, excluding any tokens)
