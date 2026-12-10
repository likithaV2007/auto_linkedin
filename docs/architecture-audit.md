# Dev2Share — Multi-Tenant & Scalable Backend Architecture Audit

## Phase 1: Current Architecture Audit

### 1. Identified Single-User / Shared-State Bottlenecks
1. **Process-Local OAuth Maps (`apps/backend/src/index.ts`)**:
   - `pendingTx` (`Map<string, PendingAuthTx>`) and `completedSessions` (`Map<string, CompletedSession>`) were stored in memory inside `createOAuthBackendServer()`. Running >1 backend instance breaks OAuth `/start -> /callback -> /exchange` whenever requests land on different replicas, and process restarts drop active logins.
   - `SlidingWindowRateLimiter` stored hit timestamps in an in-memory `Map` keyed only by `req.socket.remoteAddress`, without tenant/user isolation or shared backing store.
2. **Missing Multi-Tenant Identity & Database Ownership**:
   - No `tenants`, `users`, `projects`, `analysis_jobs`, `generated_posts`, `media_assets`, `oauth_accounts`, `publishing_jobs`, `publishing_history`, or `usage_records` schema or PostgreSQL Row-Level Security (RLS) existed.
   - `apps/extension/src/dashboardPanel.ts` passed a static `'local-user'` string to `ApprovalService` and `ActionAuthorizationService`.
3. **Synchronous Long-Running Work & No Distributed Job Queue**:
   - No Redis/BullMQ-compatible job queue, worker pool, bounded retry, stalled-job recovery, or cancellation existed on the backend.
4. **Shared Temporary Media Directory (`apps/extension/src/mediaCapture.ts`)**:
   - Media capture wrote to `os.tmpdir()/dev2share-capture-${sha1(workspacePath)}` without `tenantId/userId/projectId/jobId` path isolation, signed URLs, or retention policies.
5. **No Per-User / Per-Provider AI Concurrency & Quota Controls**:
   - No backend concurrency semaphore or per-user token/cost quota existed to prevent one tenant from exhausting provider rate limits.
6. **In-Memory Approval & Publishing State**:
   - `ApprovalService` and `PublishingHistory` operated purely in process memory without tenant/user isolation or shared persistence.

### 2. Execution Path Trace
1. **Project Analysis**: Extension scans workspace -> builds sanitized manifest -> calls AI provider -> captures media -> updates Webview state.
2. **AI Post Generation**: Extension reads project + analysis -> calls AI provider or structured composer -> saves draft locally.
3. **Media Capture**: Extension classifies project type (`mobile`, `website`, `backend`, `fullstack`) -> captures screenshots/video/code cards -> renders in Webview.
4. **LinkedIn OAuth**: Extension opens `/auth/linkedin/start` -> LinkedIn redirects to `/auth/linkedin/callback` -> Backend exchanges code for token & profile -> Extension exchanges `sessionCode` via `POST /auth/linkedin/exchange` -> stores token in IDE `SecretStorage`.
5. **Approval Validation**: SHA-256 hash binds user, project, action type, destination, and payload.
6. **LinkedIn Publishing**: Uploads approved images/video (with `WAITING_UPLOAD`/`PROCESSING` polling) -> publishes via `/rest/posts` -> records `publicationId`.
7. **Publishing History**: Stores post status, `publicationId`, caption, and media names per project.

---

## Target Multi-Tenant Distributed Architecture

```mermaid
flowchart LR
  IDE["VS Code / Antigravity Extension"] -->|HTTPS + Bearer JWT| LB["Load Balancer"]
  LB --> API1["Stateless API Instance 1"]
  LB --> API2["Stateless API Instance N"]
  API1 --> PG["PostgreSQL 16 (RLS Enabled)"]
  API2 --> PG
  API1 --> REDIS["Redis (BullMQ / Rate Limits / Sessions)"]
  API2 --> REDIS
  REDIS --> W1["Worker Pool 1"]
  REDIS --> W2["Worker Pool N"]
  W1 --> OBJ["Isolated Object Storage (tenants/users/projects/jobs)"]
  W2 --> OBJ
  W1 --> AI["AI Providers (Gemini/Groq/OpenRouter/HF/Ollama/OpenAI)"]
  W1 --> LI["LinkedIn REST APIs"]
```
