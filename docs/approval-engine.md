# Approval Engine (`@dev2linkedin/approval-orchestrator`)

- **Separate Approvals:** Independent single-use approvals for `cloud-ai-analysis`, `github-repo-create`, `github-source-push`, `linkedin-image-upload`, and `linkedin-text-publish`.
- **Binding & Expiry:** Bound to `userId`, `projectId`, `actionType`, `destination`, SHA-256 `payloadHash`, and `expiresAt`. Any payload modification invalidates the approval.
