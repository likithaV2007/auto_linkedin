# Privacy Policy — Dev2Share

## 1. Local Workspace Inspection
Dev2Share inspects files in your active workspace locally on your machine to detect project type, frameworks, languages, README summaries, and project media (logos, screenshots, videos). Sensitive files (such as `.env*`, private keys, and credential patterns) are flagged by the local security scanner and excluded from generated payloads.

## 2. External AI Services & Consent
- Local project scanning works offline without sending data to external AI services.
- Cloud AI analysis (OpenAI / Gemini adapters) is **disabled by default** and only runs when you explicitly grant consent (`cloudAiConsent`).
- When enabled, only sanitized project manifests (never raw `.env` files, private keys, or credentials) are sent to the configured AI provider.

## 3. LinkedIn Account Data & Token Storage
- When you connect LinkedIn, Dev2Share accesses your OpenID/profile identity (`sub`, `name`, `picture`, member URN) and posting permissions (`w_member_social`) strictly to preview and publish posts you approve.
- Access tokens are stored in your IDE's encrypted `SecretStorage` (`context.secrets`)—never in plaintext `globalState`, `localStorage`, Webview state, or VSIX packages.
- Non-sensitive display metadata (member name, avatar URL, drafts, publishing history) is stored in `globalState`.

## 4. Backend OAuth Service
- If you use the confidential OAuth proxy (`apps/backend`), it runs locally or on your configured `DEV2SHARE_BACKEND_URL` to exchange the LinkedIn authorization code without shipping `LINKEDIN_CLIENT_SECRET` inside the extension package.

## 5. Retention, Deletion & Explicit Approval
- Drafts (capped at 50) and publishing history remain in local IDE `globalState` until you delete them or uninstall the extension.
- Disconnecting LinkedIn deletes stored credentials from `SecretStorage` and clears cached account metadata.
- **No GitHub push or LinkedIn post is ever published without your explicit approval.** If you edit the caption or media after approving, a fresh approval is required.
