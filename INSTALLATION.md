# Installation Guide

## Build & Package VSIX
```bash
pnpm install
pnpm package
```
This produces `apps/extension/dev2linkedin-0.1.0.vsix`.

## Install into Antigravity IDE (macOS)
```bash
"/Applications/Antigravity IDE.app/Contents/Resources/app/bin/antigravity-ide" --install-extension apps/extension/dev2linkedin-0.1.0.vsix --force
```
