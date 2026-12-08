# Project Completion Engine (`@dev2linkedin/completion-engine`)

## Overview
Evaluates meaningful project completion signals without assuming IDE inactivity means completion. Completion detection only prepares analysis; no automatic external uploads or publishing occur.

## Signal Strengths
- **Strong:** Successful tests (`test-task`), successful production build (`build-task`), explicit user completion (`manual`), verified agent completion (`agent-adapter`).
- **Medium:** Git commits (`git-commit`), workspace/README changes (`workspace-change`).
- **Weak:** IDE inactivity (`ide-inactivity`). Weak signals alone never mark a project complete.

## Antigravity Agent Integration
`NullAntigravityAgentAdapter` implements `AgentIntegrationAdapter` and remains disabled (`isAvailable() === false`) because no documented Antigravity agent completion hook is available. It never accesses private chat history or undocumented internal APIs.
