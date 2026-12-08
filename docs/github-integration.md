# GitHub Integration (`@dev2linkedin/github-integration`)

- **Authentication:** `GitHubAuthService` manages authorization headers without hardcoding or logging access tokens.
- **Safety & Approvals:** `RepositoryCreationService` and `GitPushService` require explicit approval bound to destination repository, branch, and reviewed manifest, block pushes when `SecurityReport.blocked` is true, and never overwrite an existing `origin` remote (`GitRemoteManager`) or force-push.
- **Process Safety:** Uses `execFile` with argument arrays rather than shell interpolation.
