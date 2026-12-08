import { describe, expect, it, afterEach } from 'vitest';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  buildSanitizedProjectManifest,
  normalizePosixPath,
  RedactionEngine,
  SecurityScanCache,
  SecurityScanner,
} from '@dev2linkedin/security-scanner';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'd2l-sec-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) await fs.rm(dir, { recursive: true, force: true });
  }
});

describe('Security Scanner & Privacy Engine (Milestone 04)', () => {
  it('detects API keys, private keys, and .env variations without exposing raw secrets', async () => {
    const root = await makeTempDir();
    const fakeAws = 'AKIAIOSFODNN7EXAMPLE';
    const fakeGithub = 'ghp_1234567890abcdef1234567890abcdef1234';
    const fakePem = '-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA\n-----END RSA PRIVATE KEY-----';

    await fs.writeFile(path.join(root, '.env.local'), 'SECRET=12345');
    await fs.writeFile(path.join(root, '.env.example'), 'SECRET=changeme');
    await fs.mkdir(path.join(root, 'src'), { recursive: true });
    await fs.writeFile(
      path.join(root, 'src', 'config.ts'),
      `export const aws = "${fakeAws}";\nexport const gh = "${fakeGithub}";\nexport const key = \`${fakePem}\`;\n`,
    );

    const scanner = new SecurityScanner();
    const { report, githubManifest } = await scanner.scanWorkspace(root);

    expect(report.blocked).toBe(true);
    expect(report.findings.some((f) => f.ruleId === 'sensitive-env-file')).toBe(true);
    expect(report.findings.some((f) => f.ruleId === 'aws-access-key')).toBe(true);
    expect(report.findings.some((f) => f.ruleId === 'github-token')).toBe(true);
    expect(report.findings.some((f) => f.ruleId === 'private-key')).toBe(true);
    expect(report.findings.some((f) => f.ruleId === 'gitignore-missing-env')).toBe(true);

    // Ensure raw secrets are NEVER present in findings
    const serialized = JSON.stringify(report);
    expect(serialized).not.toContain(fakeAws);
    expect(serialized).not.toContain(fakeGithub);

    expect(githubManifest.blockedBySecurity).toBe(true);
    expect(githubManifest.excludedFiles).toContain('.env.local');
    expect(githubManifest.includedFiles).toContain('.env.example');
  });

  it('skips binary files, symlinks, huge files, and .dev2linkedinignore entries', async () => {
    const root = await makeTempDir();
    await fs.writeFile(path.join(root, '.dev2linkedinignore'), 'ignored_dir/\n');
    await fs.mkdir(path.join(root, 'ignored_dir'));
    await fs.writeFile(path.join(root, 'ignored_dir', 'secret.ts'), 'const aws = "AKIAIOSFODNN7EXAMPLE";');

    // Binary file with null bytes
    await fs.writeFile(path.join(root, 'data.dat'), Buffer.from([0x00, 0x01, 0x02, 0x03]));

    // Huge file (> maxFileSizeBytes)
    await fs.writeFile(path.join(root, 'huge.txt'), 'a'.repeat(2048));

    // Symlink
    await fs.writeFile(path.join(root, 'real.txt'), 'hello');
    await fs.symlink(path.join(root, 'real.txt'), path.join(root, 'link.txt'));

    const scanner = new SecurityScanner();
    const { report, githubManifest } = await scanner.scanWorkspace(root, { maxFileSizeBytes: 512 });

    expect(report.blocked).toBe(false);
    expect(report.findings).toHaveLength(0);
    expect(githubManifest.excludedFiles).toContain('ignored_dir/');
    expect(githubManifest.excludedFiles).toContain('data.dat');
    expect(githubManifest.excludedFiles).toContain('huge.txt');
    expect(githubManifest.excludedFiles).toContain('link.txt');
  });

  it('normalizes Windows and macOS paths and redacts AI manifests', () => {
    expect(normalizePosixPath('apps\\extension\\src\\index.ts')).toBe('apps/extension/src/index.ts');
    expect(normalizePosixPath('./apps/extension/src/index.ts')).toBe('apps/extension/src/index.ts');

    const redactor = new RedactionEngine();
    expect(redactor.redactText('token AKIAIOSFODNN7EXAMPLE here')).toBe(
      'token [REDACTED_AWS_KEY] here',
    );

    const sanitized = buildSanitizedProjectManifest(
      {
        projectId: 'p1',
        workspaceId: 'w1',
        projectName: 'demo',
        projectType: 'react',
        languages: ['TypeScript'],
        frameworks: ['React'],
        dependencies: [],
        description: '',
        readmeSummary: 'Connect using postgres://admin:supersecret@db.local:5432/app',
        gitBranch: 'main',
        gitRemote: null,
        projectRootReference: '.',
        detectedFiles: ['package.json'],
        confidence: 90,
        warnings: [],
      },
      false,
    );
    expect(sanitized.readmeSummary).not.toContain('supersecret');
    expect(sanitized.cloudConsentGranted).toBe(false);
  });

  it('supports scan caching and safe invalidation', async () => {
    const root = await makeTempDir();
    await fs.writeFile(path.join(root, 'index.ts'), 'export const x = 1;');

    const scanner = new SecurityScanner();
    const cache = new SecurityScanCache(60_000);
    const res = await scanner.scanWorkspace(root);

    cache.set(root, 'fp-1', res, 1000);
    expect(cache.get(root, 'fp-1', 2000)).toBe(res);
    expect(cache.get(root, 'fp-2', 2000)).toBeNull();

    cache.set(root, 'fp-1', res, 1000);
    cache.invalidate(root);
    expect(cache.get(root, 'fp-1', 2000)).toBeNull();
  });
});
