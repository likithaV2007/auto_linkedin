# Dev2LinkedIn

Antigravity-first IDE extension that turns verified local project milestones into reviewed GitHub updates and LinkedIn developer posts—with local-first security scanning and explicit per-action approvals.

## Packages
- `apps/extension` — VS Code / Antigravity IDE Extension Host & Sidebar
- `apps/webview` — React + Tailwind CSS Webview Dashboard
- `apps/backend` — Production backend config, health check, and rate-limiting helpers
- `packages/*` — `shared-types`, `validation`, `configuration`, `project-detection`, `completion-engine`, `security-scanner`, `ai-analysis`, `content-generator`, `github-integration`, `linkedin-auth`, `linkedin-publishing`, `approval-orchestrator`

## Quick Start
```bash
pnpm install
pnpm build
pnpm test
pnpm package
```
