# Workflow Orchestration (`@dev2linkedin/approval-orchestrator`)

- **End-to-End Flow:** Project detected → Analysed → Security scan passed → GitHub/Media/Post prepared → Developer reviews in Approval Center → Approved actions execute independently.
- **Partial Success:** GitHub and LinkedIn outcomes are tracked independently; overall workflow reports `partial-success` if one destination succeeds and the other fails.
