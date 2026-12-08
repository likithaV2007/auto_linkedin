import * as crypto from 'node:crypto';
import * as path from 'node:path';
import type { SecurityFinding, SecuritySeverity } from '@dev2linkedin/shared-types';
import { RedactionEngine } from './redaction';
import { normalizePosixPath } from './exclusions';

interface PatternRule {
  ruleId: string;
  title: string;
  severity: SecuritySeverity;
  category: SecurityFinding['category'];
  confidence: 'high' | 'medium' | 'low';
  regex: RegExp;
  remediation: string;
}

const SECRET_RULES: PatternRule[] = [
  {
    ruleId: 'private-key',
    title: 'Private Key Material Detected',
    severity: 'Critical',
    category: 'secret',
    confidence: 'high',
    regex: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----/g,
    remediation: 'Remove private key files from the repository and rotate the key pair.',
  },
  {
    ruleId: 'aws-access-key',
    title: 'AWS Access Key ID Detected',
    severity: 'Critical',
    category: 'secret',
    confidence: 'high',
    regex: /\bAKIA[0-9A-Z]{16}\b/g,
    remediation: 'Revoke this AWS access key in IAM and use environment variables or IAM roles.',
  },
  {
    ruleId: 'github-token',
    title: 'GitHub Personal Access Token Detected',
    severity: 'Critical',
    category: 'secret',
    confidence: 'high',
    regex: /\b(?:ghp_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{22,})\b/g,
    remediation: 'Revoke the GitHub token in Developer Settings and store it in a secret manager.',
  },
  {
    ruleId: 'stripe-live-key',
    title: 'Stripe Live API Key Detected',
    severity: 'Critical',
    category: 'secret',
    confidence: 'high',
    regex: /\b(?:sk_live_|rk_live_)[0-9a-zA-Z]{24,}\b/g,
    remediation: 'Roll the Stripe live key immediately and move it to server-side environment config.',
  },
  {
    ruleId: 'google-api-key',
    title: 'Google / Firebase API Key Detected',
    severity: 'High',
    category: 'secret',
    confidence: 'high',
    regex: /\bAIza[0-9A-Za-z_-]{35}\b/g,
    remediation: 'Restrict or rotate the Google API key in Google Cloud Console.',
  },
  {
    ruleId: 'slack-token',
    title: 'Slack API Token Detected',
    severity: 'High',
    category: 'secret',
    confidence: 'high',
    regex: /\bxox[baprs]-[0-9A-Za-z-]{10,}\b/g,
    remediation: 'Revoke the Slack token and store it outside version control.',
  },
  {
    ruleId: 'db-connection-string',
    title: 'Database Credentials in Connection String',
    severity: 'Critical',
    category: 'secret',
    confidence: 'high',
    regex: /(?:postgres|postgresql|mysql|mongodb(?:\+srv)?|redis):\/\/[^:\s]+:[^@\s]+@[^\s'"]+/gi,
    remediation: 'Move database credentials to environment variables and rotate the database password.',
  },
  {
    ruleId: 'hardcoded-secret-assignment',
    title: 'Hardcoded Secret or Password Assignment',
    severity: 'High',
    category: 'secret',
    confidence: 'medium',
    regex: /(?:password|passwd|secret|api_key|apikey|access_token|private_key)\s*[:=]\s*['"]([^'"]{8,})['"]/gi,
    remediation: 'Replace hardcoded credentials with environment variable lookups.',
  },
  {
    ruleId: 'pii-ssn',
    title: 'Potential Sensitive PII (SSN Pattern)',
    severity: 'Medium',
    category: 'pii',
    confidence: 'low',
    regex: /\b\d{3}-\d{2}-\d{4}\b/g,
    remediation: 'Verify this is not real personally identifiable information before sharing.',
  },
];

export class SecretPatternScanner {
  private readonly redactor = new RedactionEngine();

  public scanContent(relFilePath: string, content: string): SecurityFinding[] {
    const findings: SecurityFinding[] = [];
    const normalizedPath = normalizePosixPath(relFilePath);
    const lines = content.split(/\r?\n/);

    for (let i = 0; i < lines.length; i++) {
      const lineText = lines[i];
      for (const rule of SECRET_RULES) {
        rule.regex.lastIndex = 0;
        const match = rule.regex.exec(lineText);
        if (match) {
          const matchedValue = match[1] ?? match[0];
          findings.push({
            id: crypto.randomUUID(),
            ruleId: rule.ruleId,
            title: rule.title,
            severity: rule.severity,
            category: rule.category,
            filePath: normalizedPath,
            line: i + 1,
            maskedSnippet: this.redactor.maskSecret(matchedValue),
            remediation: rule.remediation,
            confidence: rule.confidence,
            resolved: false,
          });
        }
      }
    }
    return findings;
  }
}

export class EntropyBasedDetector {
  private readonly redactor = new RedactionEngine();

  public calculateShannonEntropy(str: string): number {
    const freq = new Map<string, number>();
    for (const ch of str) {
      freq.set(ch, (freq.get(ch) ?? 0) + 1);
    }
    let entropy = 0;
    for (const count of freq.values()) {
      const p = count / str.length;
      entropy -= p * Math.log2(p);
    }
    return entropy;
  }

  public scanContent(relFilePath: string, content: string): SecurityFinding[] {
    const findings: SecurityFinding[] = [];
    const normalizedPath = normalizePosixPath(relFilePath);
    const lines = content.split(/\r?\n/);
    const tokenRe = /['"]([A-Za-z0-9+/=_-]{24,})['"]/g;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (/import\s|from\s|https?:\/\//.test(line)) continue;
      tokenRe.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = tokenRe.exec(line)) !== null) {
        const candidate = m[1];
        if (/^[0-9a-f]{32,64}$/i.test(candidate)) continue; // Ignore common hex hashes
        const entropy = this.calculateShannonEntropy(candidate);
        if (entropy >= 4.3) {
          findings.push({
            id: crypto.randomUUID(),
            ruleId: 'high-entropy-token',
            title: 'High-Entropy Secret-Like String',
            severity: 'Medium',
            category: 'entropy',
            filePath: normalizedPath,
            line: i + 1,
            maskedSnippet: this.redactor.maskSecret(candidate),
            remediation: 'Verify whether this high-entropy literal is a secret and move it to env vars.',
            confidence: 'medium',
            resolved: false,
          });
        }
      }
    }
    return findings;
  }
}

export class SensitiveFileDetector {
  private static readonly ENV_RE = /^\.env(\..+)?$/i;
  private static readonly KEY_EXT_RE = /\.(pem|key|p12|pfx|jks|keystore)$/i;
  private static readonly SSH_RE = /^(id_rsa|id_dsa|id_ed25519|id_ecdsa)(\.pub)?$/i;
  private static readonly CREDS_RE = /(service[-_]?account|firebase[-_]?adminsdk|credentials|secrets?)\.json$/i;

  public inspectFileName(relFilePath: string, contentSample?: string): SecurityFinding | null {
    const normalizedPath = normalizePosixPath(relFilePath);
    const base = path.posix.basename(normalizedPath);

    if (SensitiveFileDetector.ENV_RE.test(base) && !base.endsWith('.example') && !base.endsWith('.template')) {
      return {
        id: crypto.randomUUID(),
        ruleId: 'sensitive-env-file',
        title: `Environment File Detected (${base})`,
        severity: 'Critical',
        category: 'sensitive-file',
        filePath: normalizedPath,
        maskedSnippet: `${base} (file excluded from upload)`,
        remediation: 'Keep .env files out of version control and add .env* to .gitignore.',
        confidence: 'high',
        resolved: false,
      };
    }

    if (SensitiveFileDetector.KEY_EXT_RE.test(base) || SensitiveFileDetector.SSH_RE.test(base)) {
      if (base.endsWith('.pub')) return null;
      return {
        id: crypto.randomUUID(),
        ruleId: 'sensitive-key-file',
        title: `Key or Certificate File Detected (${base})`,
        severity: 'Critical',
        category: 'sensitive-file',
        filePath: normalizedPath,
        maskedSnippet: `${base} (private key/certificate file)`,
        remediation: 'Remove private keys/certificates from the workspace or exclude them via .gitignore.',
        confidence: 'high',
        resolved: false,
      };
    }

    if (
      SensitiveFileDetector.CREDS_RE.test(base) ||
      (base.endsWith('.json') && contentSample?.includes('"private_key"') && contentSample?.includes('"client_email"'))
    ) {
      return {
        id: crypto.randomUUID(),
        ruleId: 'sensitive-service-account',
        title: `Cloud / Firebase Service Account File Detected (${base})`,
        severity: 'Critical',
        category: 'sensitive-file',
        filePath: normalizedPath,
        maskedSnippet: `${base} (service account credentials)`,
        remediation: 'Remove service account JSON files from the repo and rotate compromised keys.',
        confidence: 'high',
        resolved: false,
      };
    }

    return null;
  }
}

export class GitignoreValidator {
  public validate(gitignoreContent: string | null, sensitiveFilesFound: string[]): SecurityFinding[] {
    if (sensitiveFilesFound.length === 0) {
      return [];
    }
    const content = gitignoreContent ?? '';
    const hasEnvRule = /^\.env/m.test(content);
    const hasKeyRule = /\*\.pem|\*\.key/m.test(content);

    const findings: SecurityFinding[] = [];
    if (!hasEnvRule && sensitiveFilesFound.some((f) => path.posix.basename(f).startsWith('.env'))) {
      findings.push({
        id: crypto.randomUUID(),
        ruleId: 'gitignore-missing-env',
        title: '.gitignore Missing .env Exclusion Rule',
        severity: 'High',
        category: 'gitignore',
        filePath: '.gitignore',
        maskedSnippet: 'Missing ".env*" entry in .gitignore',
        remediation: 'Add ".env" and ".env.*" to .gitignore before pushing.',
        confidence: 'high',
        resolved: false,
      });
    }
    if (!hasKeyRule && sensitiveFilesFound.some((f) => /\.(pem|key)$/i.test(f))) {
      findings.push({
        id: crypto.randomUUID(),
        ruleId: 'gitignore-missing-keys',
        title: '.gitignore Missing Private Key Exclusion Rules',
        severity: 'High',
        category: 'gitignore',
        filePath: '.gitignore',
        maskedSnippet: 'Missing "*.pem" / "*.key" entries in .gitignore',
        remediation: 'Add "*.pem" and "*.key" to .gitignore.',
        confidence: 'high',
        resolved: false,
      });
    }
    return findings;
  }
}

export class RiskSeverityClassifier {
  public isUploadBlocked(findings: SecurityFinding[]): { blocked: boolean; reason?: string } {
    const blocking = findings.filter(
      (f) => !f.resolved && (f.severity === 'Critical' || (f.severity === 'High' && f.confidence === 'high')),
    );
    if (blocking.length > 0) {
      return {
        blocked: true,
        reason: `Blocked by ${blocking.length} unresolved Critical/High-confidence security finding(s).`,
      };
    }
    return { blocked: false };
  }

  public countBySeverity(findings: SecurityFinding[]): Record<SecuritySeverity, number> {
    const counts: Record<SecuritySeverity, number> = {
      Critical: 0,
      High: 0,
      Medium: 0,
      Low: 0,
      Informational: 0,
    };
    for (const f of findings) {
      counts[f.severity] += 1;
    }
    return counts;
  }
}
