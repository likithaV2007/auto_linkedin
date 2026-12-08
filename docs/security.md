# Security Scanner & Privacy Engine (`@dev2linkedin/security-scanner`)

## Overview
Protects developer workspaces before any metadata leaves the local machine. Security scanning runs prior to GitHub upload preparation and cloud AI analysis.

## Implemented Components
1. `SecretPatternScanner`: Detects private keys, AWS keys, GitHub tokens, Stripe keys, Google/Firebase keys, Slack tokens, database credential URLs, hardcoded secret assignments, and SSN PII patterns.
2. `EntropyBasedDetector`: Shannon entropy detector for high-entropy token literals, with false-positive filtering for hex hashes, URLs, and imports.
3. `SensitiveFileDetector`: Flags `.env*` (excluding `.example`/`.template`), `*.pem`, `*.key`, SSH private keys, and service account / credentials JSON files.
4. `FileExclusionManager`: Supports `.dev2linkedinignore`, `.gitignore`, default build/dependency exclusions, binary file skipping, and Windows/macOS path normalization.
5. `GitignoreValidator`: Verifies `.env*` and key patterns are present in `.gitignore` when sensitive files exist.
6. `RiskSeverityClassifier`: Classifies findings (`Critical`, `High`, `Medium`, `Low`, `Informational`) and blocks external uploads on unresolved Critical or high-confidence High findings.
7. `RedactionEngine`: Masks secrets in findings, logs, README summaries, and AI payloads so raw secret values are never exposed.
8. `SecurityScanCache` & `SecurityAuditRecord`: Caches scan results safely with fingerprint/TTL invalidation and stores zero-secret audit metadata.
9. AI & GitHub Privacy: `buildSanitizedProjectManifest` requires explicit `cloudAiConsent` and redacts summaries; `buildGitHubUploadManifest` lists included/excluded files and verifies staged files.
