# LinkedIn Publishing

Dev2LinkedIn publishes only after explicit user approval through the official LinkedIn REST APIs:

- **Images API**: `POST /rest/images?action=initializeUpload` → binary `PUT` → `GET /rest/images/{imageUrn}` (`AVAILABLE`)
- **Videos API**: `POST /rest/videos?action=initializeUpload` → chunked `PUT` → `POST /rest/videos?action=finalizeUpload` → `GET /rest/videos/{videoUrn}`
- **Posts API**: `POST /rest/posts` with `LinkedIn-Version` (default `202501`, configurable via `dev2linkedin.linkedinApiVersion`) and `X-Restli-Protocol-Version: 2.0.0`.

## Duplicate & Timeout Protection
- Approvals are cryptographically bound to `authorUrn`, `commentary`, and `mediaAssetUrns`.
- `IdempotencyManager` blocks duplicate submissions and flags network timeouts so users reconcile their feed before retrying.
