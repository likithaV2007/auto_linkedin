# Compatibility Matrix

| Target | Version | Status | Notes |
| --- | --- | --- | --- |
| Antigravity IDE (macOS arm64) | 1.107.0 | VSIX Installed via CLI | Verified CLI install & `--list-extensions`; live GUI window interaction not automated in headless CLI session. |
| VS Code Engine API | ^1.95.0 | Declared | Tested with mocked `vscode` API in Vitest. |
| Windows 11 / Linux / Standard VS Code | — | Not directly tested in this macOS environment | Cross-platform path normalization is unit-tested. |
