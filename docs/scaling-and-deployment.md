# Dev2Share Scaling, Deployment & Operations Guide

## Environment Variables
See [deploy/.env.example](file:///Users/hope3services/likitha/workspace/ai/auto_linkedin/deploy/.env.example).
- `AUTH_SIGNING_SECRET`: Minimum 16-byte secret for HMAC-SHA256 Bearer tokens.
- `ENCRYPTION_KEY_REFERENCE`: Key material / KMS reference for AES-256-GCM OAuth token encryption (`TenantOAuthVault`).
- `DATABASE_URL`: PostgreSQL 16 connection string with RLS enabled via `apps/backend/migrations/001_multi_tenant_schema.sql`.
- `REDIS_URL`: Shared Redis 7 instance for distributed rate limits, OAuth state/sessions, idempotency locks, and BullMQ-compatible job queues.
- `WORKER_CONCURRENCY`: Per-worker concurrent job slots.

## Horizontal Scaling
- **API Tier**: Run 2+ stateless API replicas behind a TLS load balancer (`/health`, `/readyz`, `/metrics`). All session, OAuth state, rate-limit, and job state reside in `SharedStore` / Redis / PostgreSQL, never in local process memory.
- **Worker Tier**: Scale worker replicas independently based on queue depth (`metrics.jobs.enqueued - metrics.jobs.completed`).
- **Graceful Shutdown**: `SIGTERM` / `SIGINT` triggers `server.close()` + `queue.drain(5000)` + `store.close()`.

## Monitoring & Alerts
Scrape `GET /metrics` for:
- `apiLatencyMs` (p50, p95, p99)
- `queueWaitMs` & `jobCompletionMs` (p50, p95, p99)
- `errorRate`, `activeWorkers`, `memoryMb`

## Backup & Recovery
- Enable PostgreSQL PITR / daily encrypted snapshots (`pg_dump` + WAL archiving).
- Enable Redis AOF (`--appendonly yes`).
- Rotate `AUTH_SIGNING_SECRET` and `ENCRYPTION_KEY_REFERENCE` via KMS without downtime.
