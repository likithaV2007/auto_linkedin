# Project Detection Engine (`@dev2linkedin/project-detection`)

## Overview
Scans the active workspace to produce normalized `ProjectManifest` objects without uploading source files or reading sensitive files.

## Supported Ecosystems
- **Node.js / Web:** `package.json` (Node.js, React, Next.js, Vue, Angular, TypeScript/JavaScript, Monorepo workspaces)
- **Python:** `pyproject.toml`, `requirements.txt`, `Pipfile` (Python, Django, FastAPI, Flask)
- **Flutter / Dart:** `pubspec.yaml`
- **Java / JVM:** `pom.xml`, `build.gradle`, `build.gradle.kts` (Java, Spring Boot)
- **Rust:** `Cargo.toml`
- **Go:** `go.mod`
- **PHP:** `composer.json` (PHP, Laravel)
- **.NET / C#:** `*.csproj`, `*.sln`

## Security & Limits
- Ignores `node_modules`, `.git`, `dist`, `build`, `out`, `target`, `.venv`, `venv`, `vendor`, etc.
- Never reads `.env*`, `*.pem`, `*.key`, `secrets.*`, or `credentials.*`.
- Prevents path traversal and skips symlinks.
- Respects `vscode.workspace.isTrusted` (returns empty when untrusted).
- Strips embedded credentials from `.git/config` remote URLs.
