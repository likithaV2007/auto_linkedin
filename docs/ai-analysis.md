# AI Project Analysis Engine (`@dev2linkedin/ai-analysis`)

- **Providers:** `OpenAIProvider` and `GeminiProvider` implement the shared `AIProvider` contract with `ProviderSelector`, `RetryManager`, and `TokenUsageTracker`.
- **Structured Output:** `StructuredOutputValidator` validates responses with `zod` (`AnalysisOutputSchema`), requiring `evidenceSource` on every feature claim.
- **Privacy:** Requires `cloudConsentGranted === true` on `SanitizedProjectManifest` and never transmits raw secrets or full project directories.
