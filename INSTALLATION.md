# Installation & Troubleshooting Guide

## Install from Marketplace (Once Published)
- **Visual Studio Code**: Open Extensions (`Ctrl+Shift+X` / `Cmd+Shift+X`), search for **Dev2Share**, and click **Install** *(pending Visual Studio Marketplace publication)*.
- **Google Antigravity IDE**: Open Extensions, search for **Dev2Share**, and click **Install** *(pending Open VSX Registry publication)*.

## Install from Local VSIX Package
### Build from Source
```bash
pnpm install --frozen-lockfile
pnpm package
```
This produces `apps/extension/dev2share-0.1.0.vsix`.

### Visual Studio Code (Windows / macOS / Linux)
```bash
code --install-extension apps/extension/dev2share-0.1.0.vsix --force
```

### Google Antigravity IDE (Windows / macOS / Linux)
```bash
# Windows
antigravity-ide.cmd --install-extension apps/extension/dev2share-0.1.0.vsix --force

# macOS
"/Applications/Antigravity IDE.app/Contents/Resources/app/bin/antigravity-ide" --install-extension apps/extension/dev2share-0.1.0.vsix --force
```

Reload the IDE window (`Ctrl+Shift+P` / `Cmd+Shift+P` → `Developer: Reload Window`) after installing or upgrading.

## Troubleshooting
- **Extension not visible in sidebar**: Reload the IDE window and check **Output → Dev2LinkedIn** for activation logs.
- **LinkedIn sign-in says backend unreachable**: Start the OAuth helper backend (`pnpm --filter @dev2linkedin/backend start`) or configure `DEV2SHARE_BACKEND_URL`. Live LinkedIn Native PKCE approval is currently pending LinkedIn review.
- **Media capture skips screenshots/video**: Ensure Chrome/Edge is installed on your machine for headless browser capture, or manually upload screenshots/videos in the Media Gallery.
