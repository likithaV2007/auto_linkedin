/**
 * RedactionEngine ensures raw secrets never appear in findings, logs,
 * generated READMEs, LinkedIn posts, or AI prompts.
 */
export class RedactionEngine {
  private static readonly INLINE_PATTERNS: Array<{ re: RegExp; label: string }> = [
    { re: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g, label: '[REDACTED_PRIVATE_KEY]' },
    { re: /\bAKIA[0-9A-Z]{16}\b/g, label: '[REDACTED_AWS_KEY]' },
    { re: /\b(ghp_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{22,})\b/g, label: '[REDACTED_GITHUB_TOKEN]' },
    { re: /\bxox[baprs]-[0-9A-Za-z-]{10,}\b/g, label: '[REDACTED_SLACK_TOKEN]' },
    { re: /\bsk_live_[0-9a-zA-Z]{24,}\b/g, label: '[REDACTED_STRIPE_KEY]' },
    { re: /\bAIza[0-9A-Za-z_-]{35}\b/g, label: '[REDACTED_GOOGLE_KEY]' },
    { re: /\bsk-[A-Za-z0-9]{20,}\b/g, label: '[REDACTED_API_KEY]' },
    { re: /(postgres|postgresql|mysql|mongodb(?:\+srv)?|redis):\/\/[^:\s]+:[^@\s]+@/gi, label: '$1://[REDACTED_CREDENTIALS]@' },
  ];

  public maskSecret(raw: string): string {
    const trimmed = raw.trim();
    if (trimmed.length <= 8) {
      return '****';
    }
    return `${trimmed.slice(0, 4)}****${trimmed.slice(-4)}`;
  }

  public redactText(input: string): string {
    let output = input;
    for (const { re, label } of RedactionEngine.INLINE_PATTERNS) {
      output = output.replace(re, label);
    }
    return output;
  }
}
