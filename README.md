# Dev2Share

Dev2Share is an IDE extension for **VS Code** and **Antigravity IDE** that turns your active coding projects into ready-to-publish LinkedIn updates and GitHub releases—with local-first security scanning and explicit approval before anything is shared.

## Architecture

- `apps/extension` — VS Code / Antigravity IDE Extension Host, Sidebar, and Webview Dashboard Host
- `apps/webview` — React + Tailwind CSS Webview Dashboard
- `apps/backend` — OAuth exchange, health check, and rate-limiting service
- `packages/*` — `shared-types`, `validation`, `configuration`, `project-detection`, `completion-engine`, `security-scanner`, `ai-analysis`, `content-generator`, `github-integration`, `linkedin-auth`, `linkedin-publishing`, `approval-orchestrator`

## Quick Start

```bash
pnpm install
pnpm build
pnpm test
pnpm package
```

## Links

- **Privacy Policy**: [PRIVACY.md](PRIVACY.md)
- **Compatibility Matrix**: [COMPATIBILITY.md](COMPATIBILITY.md)
- **Support & Issues**: https://github.com/likithaV2007/auto_linkedin/issues
