# LinkedIn OAuth Authentication (`@dev2linkedin/linkedin-auth`)

- **Official OAuth 2.0 Flow:** Authorization Code Flow with initial scope `w_member_social`.
- **Security:** Exact redirect URI validation (`RedirectURIValidator`), single-use CSRF state tokens (`OAuthStateManager`), AES-256-GCM encrypted token storage (`TokenVault`), and server-side-only Client Secret handling.
- **Developer Portal Setup:** Register an app in the LinkedIn Developer Portal, enable the **Share on LinkedIn** product (`w_member_social`), and configure `LINKEDIN_CLIENT_ID`, `LINKEDIN_CLIENT_SECRET`, `LINKEDIN_REDIRECT_URI`, `LINKEDIN_API_VERSION`, and `ENCRYPTION_KEY_REFERENCE`.
