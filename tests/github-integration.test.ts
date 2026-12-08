import { describe, expect, it, vi } from 'vitest';
import {
  GitHubAuthService,
  GitHubError,
  GitPushService,
  GitRemoteManager,
  PushVerificationService,
  RepositoryCreationService,
  RepositoryDetectionService,
  RepositoryHistory,
} from '@dev2linkedin/github-integration';
import type { GitHubUploadManifest, SecurityReport } from '@dev2linkedin/shared-types';

const cleanReport: SecurityReport = {
  scanId: 's1',
  timestamp: new Date().toISOString(),
  blocked: false,
  findings: [],
  audit: {
    scanId: 's1',
    timestamp: new Date().toISOString(),
    workspaceRoot: '/repo',
    filesScanned: 5,
    filesExcluded: 1,
    findingCounts: { Critical: 0, High: 0, Medium: 0, Low: 0, Informational: 0 },
    blocked: false,
    durationMs: 10,
    timedOut: false,
  },
};

const cleanManifest: GitHubUploadManifest = {
  includedFiles: ['src/index.ts'],
  excludedFiles: ['.env'],
  stagedFilesVerified: true,
  blockedBySecurity: false,
};

describe('GitHub Integration (Milestone 07)', () => {
  it('detects git branch and remote, and refuses to overwrite an existing remote', async () => {
    const runner = vi.fn(async (_file: string, args: string[]) => {
      if (args[0] === 'rev-parse') return { stdout: 'main\n', stderr: '' };
      if (args[0] === 'remote' && args[1] === 'get-url') {
        return { stdout: 'https://github.com/acme/existing.git\n', stderr: '' };
      }
      return { stdout: '', stderr: '' };
    });

    const detection = new RepositoryDetectionService(runner);
    expect(await detection.detect('/repo')).toEqual({
      isGitRepo: true,
      branch: 'main',
      remoteUrl: 'https://github.com/acme/existing.git',
    });

    const remoteMgr = new GitRemoteManager(runner);
    await expect(
      remoteMgr.addOriginIfMissing('/repo', 'https://github.com/acme/new.git'),
    ).rejects.toMatchObject({ code: 'remote_exists' });
  });

  it('requires explicit approval for repository creation and push, and blocks on security findings', async () => {
    const auth = new GitHubAuthService();
    auth.setToken('gho_test_token');

    const creator = new RepositoryCreationService((async () =>
      new Response(
        JSON.stringify({
          name: 'my-repo',
          owner: { login: 'acme' },
          clone_url: 'https://github.com/acme/my-repo.git',
          html_url: 'https://github.com/acme/my-repo',
        }),
        { status: 201 },
      )) as typeof fetch);

    await expect(
      creator.createRepository(auth, {
        name: 'my-repo',
        description: 'test',
        visibility: 'private',
        approved: false,
      }),
    ).rejects.toMatchObject({ code: 'approval_required' });

    await expect(
      creator.createRepository(auth, {
        name: 'bad repo name!',
        description: 'test',
        visibility: 'private',
        approved: true,
      }),
    ).rejects.toMatchObject({ code: 'invalid_repo_name' });

    const created = await creator.createRepository(auth, {
      name: 'my-repo',
      description: 'test',
      visibility: 'private',
      approved: true,
    });
    expect(created.htmlUrl).toBe('https://github.com/acme/my-repo');

    const pushRunner = vi.fn(async () => ({ stdout: '', stderr: '' }));
    const pusher = new GitPushService(pushRunner);

    await expect(
      pusher.pushBranch({
        cwd: '/repo',
        branch: 'main',
        destinationRepo: 'acme/my-repo',
        manifest: cleanManifest,
        securityReport: { ...cleanReport, blocked: true },
        approval: { approved: true, destinationRepo: 'acme/my-repo', branch: 'main', manifestHash: 'h1' },
      }),
    ).rejects.toMatchObject({ code: 'security_blocked' });

    await pusher.pushBranch({
      cwd: '/repo',
      branch: 'main',
      destinationRepo: 'acme/my-repo',
      manifest: cleanManifest,
      securityReport: cleanReport,
      approval: { approved: true, destinationRepo: 'acme/my-repo', branch: 'main', manifestHash: 'h1' },
    });
    expect(pushRunner).toHaveBeenCalledWith('git', ['push', '-u', 'origin', 'main'], '/repo');

    const verifier = new PushVerificationService(async () => ({
      stdout: 'https://github.com/acme/my-repo.git\n',
      stderr: '',
    }));
    expect((await verifier.verifyRemote('/repo')).verified).toBe(true);

    const history = new RepositoryHistory();
    history.add({
      name: 'my-repo',
      owner: 'acme',
      url: created.htmlUrl,
      visibility: 'private',
      branch: 'main',
      pushedAt: new Date().toISOString(),
    });
    expect(history.list()).toHaveLength(1);
    expect(GitHubError).toBeDefined();
  });
});
