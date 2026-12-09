import * as crypto from 'node:crypto';
import type {
  LinkedInPostDraft,
  PostGenerationOptions,
  PostStyle,
  PostVersion,
  ProjectAnalysisResult,
  ProjectManifest,
} from '@dev2linkedin/shared-types';

export const LINKEDIN_MAX_CHARS = 3000;
export const MAX_HASHTAGS = 6;

export function countCharacters(text: string): { count: number; remaining: number; withinLimit: boolean } {
  const count = text.length;
  return {
    count,
    remaining: LINKEDIN_MAX_CHARS - count,
    withinLimit: count <= LINKEDIN_MAX_CHARS,
  };
}

export class HashtagGenerator {
  public generate(technologies: string[], frameworks: string[], limit = MAX_HASHTAGS): string[] {
    const raw = [...technologies, ...frameworks, 'SoftwareEngineering', 'BuildInPublic'];
    const tags = new Set<string>();
    for (const item of raw) {
      const cleaned = item.replace(/[^a-zA-Z0-9]/g, '');
      if (cleaned.length >= 2) {
        tags.add(`#${cleaned}`);
      }
      if (tags.size >= limit) break;
    }
    return Array.from(tags);
  }

  public normalize(hashtags: string[], limit = MAX_HASHTAGS): string[] {
    const result: string[] = [];
    for (const tag of hashtags) {
      const clean = tag.trim().replace(/^#+/, '').replace(/[^a-zA-Z0-9_]/g, '');
      if (clean.length > 0 && !result.includes(`#${clean}`)) {
        result.push(`#${clean}`);
      }
      if (result.length >= limit) break;
    }
    return result;
  }
}

export class PostTemplateManager {
  public buildHook(projectName: string, style: PostStyle, includeEmojis: boolean): string {
    const e = includeEmojis;
    switch (style) {
      case 'technical-showcase':
        return `${e ? '⚙️ ' : ''}Under the hood of ${projectName}: architecture & engineering highlights.${e ? ' 🔧' : ''}`;
      case 'development-journey':
        return `${e ? '🧭 ' : ''}What I learned building ${projectName}.${e ? ' 💭' : ''}`;
      case 'new-project-launch':
        return `${e ? '🎉 ' : ''}Introducing ${projectName}!${e ? ' 🚀' : ''}`;
      case 'portfolio-showcase':
        return `${e ? '🌟 ' : ''}Project Spotlight: ${projectName}.${e ? ' ✨' : ''}`;
      case 'learning-achievement':
        return `${e ? '🏆 ' : ''}Milestone reached on ${projectName}!${e ? ' 🎯' : ''}`;
      case 'professional-announcement':
      default:
        return `${e ? '🚀 ' : ''}Excited to share my latest work on ${projectName}!${e ? ' ✨' : ''}`;
    }
  }
}

export class PostValidator {
  public isValidGithubUrl(url: string): boolean {
    try {
      const parsed = new URL(url);
      return (
        (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
        (parsed.hostname === 'github.com' || parsed.hostname.endsWith('.github.com'))
      );
    } catch {
      return false;
    }
  }

  public validateDraft(draft: Pick<LinkedInPostDraft, 'fullText' | 'hashtags' | 'githubUrl'>): {
    valid: boolean;
    errors: string[];
  } {
    const errors: string[] = [];
    if (draft.fullText.trim().length === 0) {
      errors.push('Post content cannot be empty.');
    }
    if (draft.fullText.length > LINKEDIN_MAX_CHARS) {
      errors.push(`Post exceeds LinkedIn limit of ${LINKEDIN_MAX_CHARS} characters.`);
    }
    if (draft.hashtags.length > MAX_HASHTAGS) {
      errors.push(`Hashtags exceed maximum limit of ${MAX_HASHTAGS}.`);
    }
    if (draft.githubUrl && !this.isValidGithubUrl(draft.githubUrl)) {
      errors.push('Repository link must be a valid GitHub URL.');
    }
    return { valid: errors.length === 0, errors };
  }
}

function formatCategory(rawType: string): string {
  const map: Record<string, string> = {
    nodejs: 'Node.js',
    nextjs: 'Next.js',
    react: 'React',
    vue: 'Vue.js',
    angular: 'Angular',
    website: 'Website / Web App',
    'vscode-extension': 'IDE Extension',
    cli: 'CLI Tool',
    'mobile-app': 'Mobile App',
    'desktop-app': 'Desktop App',
    flutter: 'Flutter',
    dart: 'Dart',
    python: 'Python',
    django: 'Django',
    fastapi: 'FastAPI',
    flask: 'Flask',
    java: 'Java',
    'spring-boot': 'Spring Boot',
    rust: 'Rust',
    go: 'Go',
    php: 'PHP',
    laravel: 'Laravel',
    dotnet: '.NET',
    csharp: 'C#',
  };
  return map[rawType.toLowerCase()] ?? rawType;
}

export class PostGenerationService {
  private readonly templates = new PostTemplateManager();
  private readonly hashtagGen = new HashtagGenerator();
  private readonly validator = new PostValidator();

  public generateFromProject(
    project: ProjectManifest,
    options: PostGenerationOptions,
    analysis?: ProjectAnalysisResult | null,
  ): LinkedInPostDraft {
    const projectName = analysis?.projectName ?? project.projectName;
    const rawDescription =
      options.customDescription?.trim() ||
      analysis?.description ||
      project.readmeSummary ||
      project.description ||
      `${projectName} helps turn complex work into clear, shareable results without manual effort.`;

    // Clean any stray markdown/file references so everyone (technical or non-technical) can read it easily.
    const cleanDescription = rawDescription
      .replace(/\b[A-Z_]+\.md\b/g, '')
      .replace(/\s*-\s*(?:Privacy Policy|Compatibility Matrix|Support & Issues)\s*:[^.]*/gi, '')
      .replace(/\s{2,}/g, ' ')
      .trim();

    const technologies = analysis?.mainTechnologies?.length
      ? analysis.mainTechnologies
      : project.languages;
    const frameworks = analysis?.frameworks?.length ? analysis.frameworks : project.frameworks;

    const categoryLabel = formatCategory(project.projectType);
    const stackSummary = Array.from(new Set([...technologies, ...frameworks])).join(', ');
    const isShortTemplate =
      cleanDescription.length < 140 || /^a new (?:flutter|react|node\.js|python) project\.?$/i.test(cleanDescription);

    const expandedOverview = isShortTemplate
      ? `${cleanDescription} Built as a ${categoryLabel} application${stackSummary ? ` powered by ${stackSummary}` : ''}, ${projectName} focuses on clean architecture, smooth user experience, and reliable cross-platform workflows.`
      : cleanDescription;

    const description =
      options.customDescription?.trim() && !isShortTemplate
        ? expandedOverview
        : `${expandedOverview}\n\nWhy we built it: We wanted a dependable, well-structured ${categoryLabel} experience that stays fast, maintainable, and easy for users to navigate every day.`;

    const problemStatement =
      options.problemStatement?.trim() ||
      `Building a modern ${categoryLabel} product like ${projectName} requires balancing clean architecture, responsive UX, and consistent delivery—without letting documentation or release updates fall behind.`;

    const hook = this.templates.buildHook(projectName, options.style, options.includeEmojis);
    const bullet = options.includeEmojis ? '✅ ' : '- ';
    const verifiedFeatures =
      analysis?.features?.map((f) => `${bullet}${f.claim}`).slice(0, 4) ?? [];

    const fallbackHighlights: string[] = [];
    if (verifiedFeatures.length === 0) {
      if (technologies.length > 0) {
        fallbackHighlights.push(`${bullet}Core stack: ${technologies.join(', ')}`);
      }
      if (frameworks.length > 0) {
        fallbackHighlights.push(`${bullet}Frameworks & tooling: ${frameworks.join(', ')}`);
      }
      if (project.gitBranch) {
        fallbackHighlights.push(`${bullet}Active branch: ${project.gitBranch}`);
      }
    }
    const highlights = verifiedFeatures.length > 0 ? verifiedFeatures : fallbackHighlights;

    const techLine =
      technologies.length > 0 || frameworks.length > 0
        ? `Built with: ${Array.from(new Set([...technologies, ...frameworks])).join(', ')}.`
        : '';

    const hashtags = options.includeHashtags
      ? this.hashtagGen.generate(technologies, frameworks)
      : [];

    const validGithubUrl =
      options.githubUrl && this.validator.isValidGithubUrl(options.githubUrl)
        ? options.githubUrl
        : project.gitRemote && this.validator.isValidGithubUrl(project.gitRemote)
          ? project.gitRemote
          : null;

    const postDate = new Date().toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });

    const e = options.includeEmojis;
    const parts = [
      hook,
      '',
      `${e ? '📌 ' : ''}Project: ${projectName}`,
      `${e ? '🧩 ' : ''}Category: ${formatCategory(project.projectType)}`,
      `${e ? '📅 ' : ''}Date: ${postDate}`,
      ...(options.developedBy ? [`${e ? '👩‍💻 ' : ''}Created By: ${options.developedBy}`] : []),
      ...(options.teamCrew ? [`${e ? '👥 ' : ''}Team / Crew: ${options.teamCrew}`] : []),
      '',
      `${e ? '❓ ' : ''}Why This Matters:`,
      problemStatement,
      '',
      `${e ? '💡 ' : ''}What We Built & Why:`,
      description,
      ...(highlights.length > 0 ? ['', `${e ? '✨ ' : ''}Key Highlights:`, ...highlights] : []),
      ...(techLine ? ['', `${e ? '🛠️ ' : ''}${techLine}`] : []),
      ...(options.attachedMediaSummary ? ['', `${e ? '🎬 ' : ''}${options.attachedMediaSummary}`] : []),
      ...(validGithubUrl ? ['', `${e ? '🔗 ' : ''}Project Link: ${validGithubUrl}`] : []),
      '',
      `${e ? '💬 ' : ''}Feedback, ideas, and questions from everyone are always welcome!${e ? ' 🙌' : ''}`,
      ...(hashtags.length > 0 ? ['', `${e ? '🏷️ ' : ''}${hashtags.join(' ')}`] : []),
    ];

    let fullText = parts.join('\n').slice(0, LINKEDIN_MAX_CHARS);
    if (fullText.length < 520) {
      const extraNote = `\n\n${e ? '📈 ' : ''}Focused on clean engineering, modular design, and practical real-world usability in ${categoryLabel} development.`;
      fullText = (
        parts.slice(0, -1).join('\n') +
        extraNote +
        (hashtags.length > 0 ? `\n\n${e ? '🏷️ ' : ''}${hashtags.join(' ')}` : '')
      ).slice(0, LINKEDIN_MAX_CHARS);
    }
    const now = new Date().toISOString();
    const version: PostVersion = {
      versionId: crypto.randomUUID(),
      content: fullText,
      hashtags,
      createdAt: now,
      note: `Generated (${options.style}, ${options.tone})`,
    };

    return {
      draftId: crypto.randomUUID(),
      projectId: project.projectId,
      style: options.style,
      hook,
      body: description,
      hashtags,
      githubUrl: validGithubUrl,
      fullText,
      characterCount: fullText.length,
      status: 'draft',
      versions: [version],
      updatedAt: now,
    };
  }
}

export class DraftManager {
  private readonly drafts = new Map<string, LinkedInPostDraft>();

  public save(draft: LinkedInPostDraft): LinkedInPostDraft {
    this.drafts.set(draft.draftId, draft);
    return draft;
  }

  public updateContent(
    draftId: string,
    fullText: string,
    hashtags: string[],
    note = 'Manual edit',
  ): LinkedInPostDraft | null {
    const existing = this.drafts.get(draftId);
    if (!existing) return null;
    const now = new Date().toISOString();
    const nextVersion: PostVersion = {
      versionId: crypto.randomUUID(),
      content: fullText,
      hashtags,
      createdAt: now,
      note,
    };
    const updated: LinkedInPostDraft = {
      ...existing,
      fullText,
      hashtags,
      characterCount: fullText.length,
      versions: [nextVersion, ...existing.versions],
      updatedAt: now,
    };
    this.drafts.set(draftId, updated);
    return updated;
  }

  public requestApproval(draftId: string): LinkedInPostDraft | null {
    const existing = this.drafts.get(draftId);
    if (!existing) return null;
    const updated: LinkedInPostDraft = {
      ...existing,
      status: 'pending-approval',
      updatedAt: new Date().toISOString(),
    };
    this.drafts.set(draftId, updated);
    return updated;
  }

  public list(): LinkedInPostDraft[] {
    return Array.from(this.drafts.values()).sort(
      (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime(),
    );
  }

  public get(draftId: string): LinkedInPostDraft | undefined {
    return this.drafts.get(draftId);
  }

  public delete(draftId: string): boolean {
    return this.drafts.delete(draftId);
  }

  public exportSnapshot(maxDrafts = 50): { schemaVersion: number; drafts: LinkedInPostDraft[] } {
    return {
      schemaVersion: 1,
      drafts: this.list().slice(0, maxDrafts),
    };
  }

  public restoreSnapshot(raw: unknown): number {
    this.drafts.clear();
    if (!raw || typeof raw !== 'object') return 0;

    const candidateList = Array.isArray(raw)
      ? raw
      : Array.isArray((raw as { drafts?: unknown }).drafts)
        ? (raw as { drafts: unknown[] }).drafts
        : [];

    let restored = 0;
    for (const item of candidateList) {
      if (!item || typeof item !== 'object') continue;
      const d = item as Partial<LinkedInPostDraft>;
      if (
        typeof d.draftId !== 'string' ||
        typeof d.projectId !== 'string' ||
        typeof d.fullText !== 'string'
      ) {
        continue;
      }
      const normalized: LinkedInPostDraft = {
        draftId: d.draftId,
        projectId: d.projectId,
        style: d.style ?? 'professional-announcement',
        hook: typeof d.hook === 'string' ? d.hook : '',
        body: typeof d.body === 'string' ? d.body : '',
        hashtags: Array.isArray(d.hashtags) ? d.hashtags.filter((h): h is string => typeof h === 'string') : [],
        githubUrl: typeof d.githubUrl === 'string' ? d.githubUrl : null,
        fullText: d.fullText,
        characterCount: typeof d.characterCount === 'number' ? d.characterCount : d.fullText.length,
        status: d.status === 'pending-approval' ? 'pending-approval' : 'draft',
        versions: Array.isArray(d.versions) ? d.versions : [],
        updatedAt: typeof d.updatedAt === 'string' ? d.updatedAt : new Date().toISOString(),
      };
      this.drafts.set(normalized.draftId, normalized);
      restored++;
    }
    return restored;
  }
}
