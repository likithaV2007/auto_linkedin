# LinkedIn Publishing Engine (`@dev2linkedin/linkedin-publishing`)

- **Official APIs:** Uses LinkedIn **Posts API** (`/rest/posts`) and **Images API** (`/rest/images?action=initializeUpload`) with configurable `LinkedIn-Version`. Never uses deprecated UGC Posts API.
- **Approval & Idempotency:** Both image upload and post publishing require bound `PublishingApproval` (author URN, content hash, media asset URNs) and `IdempotencyManager` prevents duplicate publication.
