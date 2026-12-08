# Configuration

## Extension Settings
- `dev2linkedin.autoAnalyse`: Automatically analyse workspace on startup (`false`).
- `dev2linkedin.logLevel`: Output channel verbosity (`debug` | `info` | `warn` | `error`).
- `dev2linkedin.defaultTone`: Default post tone (`professional` | `storytelling` | `technical`).
- `dev2linkedin.completion.enabled`: Enable completion signal detection (`true`).
- `dev2linkedin.completion.cooldownMinutes`: Cooldown between notifications (`5`).
- `dev2linkedin.completion.notifyOnComplete`: Show completion notifications (`true`).
- `dev2linkedin.completion.excludedProjects`: Excluded project names/IDs (`[]`).

## Backend Environment Variables
- `PORT` (default `4100`)
- `LINKEDIN_CLIENT_ID`
- `LINKEDIN_CLIENT_SECRET`
- `LINKEDIN_REDIRECT_URI`
- `LINKEDIN_API_VERSION` (default `202501`)
- `ENCRYPTION_KEY_REFERENCE`
