import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type {
  GitHubRepositoryRecord,
  GitHubUploadManifest,
  GitHubVisibility,
  SecurityReport,
} from '@dev2linkedin/shared-types';

const execFileAsync = promisify(execFile);

export type ProcessRunner = (
  file: string,
  args: string[],
  cwd: string,
) => Promise<{ stdout: string; stderr: string }>;

export const defaultProcessRunner: ProcessRunner = async (file, args, cwd) => {
  return execFileAsync(file, args, { cwd, timeout: 15_000 });
};

export interface GitHubApproval {
  approved: boolean;
  destinationRepo: string;
  branch: string;
  manifestHash: string;
}

export class GitHubError extends Error {
  constructor(
    public readonly code:
      | 'unauthorized'
      | 'invalid_repo_name'
      | 'remote_exists'
      | 'approval_required'
      | 'security_blocked'
      | 'push_failed'
      | 'api_error',
    message: string,
  ) {
    super(message);
    this.name = 'GitHubError';
  }
}

export class GitHubErrorMapper {
  public mapHttpStatus(status: number, context: string): GitHubError {
    if (status === 401 || status === 403) {
      return new GitHubError('unauthorized', `${context}: GitHub authentication expired or unauthorized.`);
    }
    if (status === 422) {
      return new GitHubError('invalid_repo_name', `${context}: Repository already exists or name is invalid.`);
    }
    return new GitHubError('api_error', `${context}: GitHub API returned HTTP ${status}.`);
  }
}

export class GitHubAuthService {
  private token: string | null = null;

  public setToken(token: string): void {
    if (!token || token.trim().length === 0) {
      throw new GitHubError('unauthorized', 'GitHub access token cannot be empty.');
    }
    this.token = token.trim();
  }

  public isAuthenticated(): boolean {
    return this.token !== null;
  }

  public getAuthHeader(): string {
    if (!this.token) {
      throw new GitHubError('unauthorized', 'GitHub is not authenticated.');
    }
    return `Bearer ${this.token}`;
  }

  public clear(): void {
    this.token = null;
  }
}

export class RepositoryVisibilityManager {
  public validate(visibility: GitHubVisibility): GitHubVisibility {
    if (visibility !== 'public' && visibility !== 'private') {
      throw new GitHubError('invalid_repo_name', 'Visibility must be "public" or "private".');
    }
    return visibility;
  }
}

export class RepositoryDetectionService {
  constructor(private readonly runner: ProcessRunner = defaultProcessRunner) {}

  public async detect(cwd: string): Promise<{
    isGitRepo: boolean;
    branch: string | null;
    remoteUrl: string | null;
  }> {
    try {
      const { stdout: branchOut } = await this.runner('git', ['rev-parse', '--abbrev-ref', 'HEAD'], cwd);
      const branch = branchOut.trim() || null;
      let remoteUrl: string | null = null;
      try {
        const { stdout: remoteOut } = await this.runner('git', ['remote', 'get-url', 'origin'], cwd);
        remoteUrl = remoteOut.trim() || null;
      } catch {
        remoteUrl = null;
      }
      return { isGitRepo: true, branch, remoteUrl };
    } catch {
      return { isGitRepo: false, branch: null, remoteUrl: null };
    }
  }
}

export class RepositoryCreationService {
  private readonly errorMapper = new GitHubErrorMapper();
  private readonly visibilityMgr = new RepositoryVisibilityManager();

  constructor(private readonly fetcher: typeof fetch = fetch) {}

  public validateRepoName(name: string): string {
    const trimmed = name.trim();
    if (!/^[a-zA-Z0-9._-]{1,100}$/.test(trimmed)) {
      throw new GitHubError(
        'invalid_repo_name',
        'Repository name must be 1-100 alphanumeric, dot, underscore, or hyphen characters.',
      );
    }
    return trimmed;
  }

  public async createRepository(
    auth: GitHubAuthService,
    params: { name: string; description: string; visibility: GitHubVisibility; approved: boolean },
  ): Promise<{ name: string; owner: string; cloneUrl: string; htmlUrl: string }> {
    if (!params.approved) {
      throw new GitHubError('approval_required', 'Explicit approval is required to create a GitHub repository.');
    }

    const name = this.validateRepoName(params.name);
    const visibility = this.visibilityMgr.validate(params.visibility);

    const res = await this.fetcher('https://api.github.com/user/repos', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: auth.getAuthHeader(),
        Accept: 'application/vnd.github+json',
      },
      body: JSON.stringify({
        name,
        description: params.description,
        private: visibility === 'private',
      }),
    });

    if (!res.ok) {
      throw this.errorMapper.mapHttpStatus(res.status, 'Repository creation failed');
    }

    const data = (await res.json()) as {
      name: string;
      owner?: { login?: string };
      clone_url: string;
      html_url: string;
    };

    return {
      name: data.name,
      owner: data.owner?.login ?? 'unknown',
      cloneUrl: data.clone_url,
      htmlUrl: data.html_url,
    };
  }
}

export class GitRemoteManager {
  constructor(private readonly runner: ProcessRunner = defaultProcessRunner) {}

  public async addOriginIfMissing(cwd: string, remoteUrl: string): Promise<void> {
    try {
      const existing = await this.runner('git', ['remote', 'get-url', 'origin'], cwd);
      if (existing.stdout.trim().length > 0) {
        throw new GitHubError(
          'remote_exists',
          'Remote "origin" already exists and will not be overwritten automatically.',
        );
      }
    } catch (err) {
      if (err instanceof GitHubError) throw err;
    }

    await this.runner('git', ['remote', 'add', 'origin', remoteUrl], cwd);
  }
}

export class GitPushService {
  constructor(private readonly runner: ProcessRunner = defaultProcessRunner) {}

  public async pushBranch(params: {
    cwd: string;
    branch: string;
    destinationRepo: string;
    manifest: GitHubUploadManifest;
    securityReport: SecurityReport;
    approval: GitHubApproval;
  }): Promise<void> {
    if (params.securityReport.blocked || params.manifest.blockedBySecurity) {
      throw new GitHubError(
        'security_blocked',
        'Push blocked: resolve Critical/High security findings before pushing.',
      );
    }

    if (
      !params.approval.approved ||
      params.approval.destinationRepo !== params.destinationRepo ||
      params.approval.branch !== params.branch
    ) {
      throw new GitHubError(
        'approval_required',
        'Explicit approval bound to destination repository, branch, and manifest is required.',
      );
    }

    if (!/^[a-zA-Z0-9._/-]+$/.test(params.branch)) {
      throw new GitHubError('push_failed', 'Invalid branch name.');
    }

    try {
      await this.runner('git', ['push', '-u', 'origin', params.branch], params.cwd);
    } catch (err) {
      throw new GitHubError(
        'push_failed',
        `Git push failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
}

export class PushVerificationService {
  constructor(private readonly runner: ProcessRunner = defaultProcessRunner) {}

  public async verifyRemote(cwd: string): Promise<{ remoteUrl: string; verified: boolean }> {
    try {
      const { stdout } = await this.runner('git', ['remote', 'get-url', 'origin'], cwd);
      const remoteUrl = stdout.trim();
      return { remoteUrl, verified: remoteUrl.length > 0 };
    } catch {
      return { remoteUrl: '', verified: false };
    }
  }
}

export class RepositoryHistory {
  private readonly records: GitHubRepositoryRecord[] = [];

  public add(record: GitHubRepositoryRecord): void {
    this.records.unshift(record);
  }

  public list(): GitHubRepositoryRecord[] {
    return [...this.records];
  }
}
