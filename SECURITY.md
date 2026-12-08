# Security Policy

- Webview enforces strict nonce-based CSP (`default-src 'none'`, `connect-src 'none'`, `frame-src 'none'`).
- Incoming Webview messages are runtime-validated via `@dev2linkedin/validation`.
- Tokens are encrypted at rest with AES-256-GCM (`TokenVault`).
- Git commands use `execFile` with argument arrays—never shell interpolation.
- Critical and high-confidence security findings block external uploads by default.
