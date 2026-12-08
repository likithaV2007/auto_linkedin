# LinkedIn Authentication (Native OAuth 2.0 PKCE)

Dev2LinkedIn uses LinkedIn's native OAuth 2.0 Authorization Code flow with PKCE (`S256`) and a dynamically allocated loopback HTTP callback bound strictly to `127.0.0.1`.

## Prerequisites (LinkedIn Developer Portal)
1. Create an application in the LinkedIn Developer Portal.
2. Request and enable the following products:
   - **Sign In with LinkedIn using OpenID Connect** (`openid`, `profile`)
   - **Share on LinkedIn** (`w_member_social`)
3. Enable **Native PKCE** for the application (required for public desktop/IDE clients without a `client_secret`).
4. Register the loopback redirect URI pattern (`http://127.0.0.1:<port>/callback`).
5. Provide the public `LINKEDIN_CLIENT_ID` environment variable for the extension host. Never embed a `client_secret` in the extension.

## Token Storage
- Credentials (`accessToken`, `expiresAt`, `scope`, `refreshToken`) are stored in VS Code `SecretStorage` (`dev2linkedin.linkedin.credentials`).
- Non-secret member metadata (`sub`, `urn`, `name`) is stored separately in `globalState` (`dev2linkedin.linkedin.accountMetadata`).
- Disconnecting deletes both credentials and metadata.
