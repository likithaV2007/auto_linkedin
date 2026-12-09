import * as crypto from 'node:crypto';
import type {
  LinkedInPostDraft,
  PostGenerationOptions,
  PostStyle,
  PostVersion,
  ProjectAnalysisResult,
  ProjectManifest,
  StructuredLinkedInPost,
} from '@dev2linkedin/shared-types';

export const LINKEDIN_MAX_CHARS = 3000;
export const MAX_HASHTAGS = 6;
const TARGET_MIN_HASHTAGS = 3;
const TARGET_MAX_HASHTAGS = 5;

const GENERIC_HYPE_RE =
  /\b(?:game[- ]changer|revolutionize[ds]?|disruptive|synergy|10x faster|thousands of users|thrilled to announce|delighted to unveil|unprecedented)\b/i;

export interface PostAiCompleter {
  id: string;
  complete(request: {
    systemPrompt: string;
    userPrompt: string;
    maxTokens?: number;
  }): Promise<{ content: string }>;
}

export function countCharacters(text: string): { count: number; remaining: number; withinLimit: boolean } {
  const count = text.length;
  return {
    count,
    remaining: LINKEDIN_MAX_CHARS - count,
    withinLimit: count <= LINKEDIN_MAX_CHARS,
  };
}

export function countWords(text: string): number {
  return text
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
}

function formatCategory(rawType: string): string {
  const map: Record<string, string> = {
    nodejs: 'Node.js',
    express: 'Express / Node.js',
    nestjs: 'NestJS',
    nextjs: 'Next.js',
    nuxt: 'Nuxt',
    react: 'React',
    vue: 'Vue.js',
    angular: 'Angular',
    svelte: 'Svelte',
    astro: 'Astro',
    website: 'web',
    fullstack: 'full-stack',
    'vscode-extension': 'IDE extension',
    cli: 'CLI tool',
    'mobile-app': 'mobile',
    'desktop-app': 'desktop',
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

export function inferTargetAudience(
  project: ProjectManifest,
  analysis?: ProjectAnalysisResult | null,
): string {
  if (analysis?.targetUsers?.length) {
    return analysis.targetUsers.slice(0, 3).join(', ');
  }
  const t = project.projectType.toLowerCase();
  if (['flutter', 'dart', 'mobile-app', 'android', 'ios'].includes(t)) {
    return 'mobile developers and everyday app users';
  }
  if (['react', 'nextjs', 'vue', 'nuxt', 'angular', 'svelte', 'astro', 'website'].includes(t)) {
    return 'frontend engineers, product builders, and web users';
  }
  if (['fastapi', 'django', 'flask', 'express', 'nestjs', 'spring-boot', 'go', 'laravel', 'csharp', 'nodejs'].includes(t)) {
    return 'backend engineers and software architects';
  }
  if (t === 'fullstack') {
    return 'full-stack engineers and technical founders';
  }
  if (t === 'vscode-extension' || t === 'cli') {
    return 'software developers and engineering teams';
  }
  return 'software engineers and builders';
}

export function estimateComplexityRange(
  project: ProjectManifest,
  analysis?: ProjectAnalysisResult | null,
): { complexity: 'simple' | 'standard' | 'complex'; minWords: number; maxWords: number } {
  const signalCount =
    (analysis?.features?.length ?? 0) +
    (analysis?.backendComponents?.length ?? 0) +
    (analysis?.frontendComponents?.length ?? 0) +
    (analysis?.integrations?.length ?? 0) +
    (project.isMonorepo ? 3 : 0);

  if (signalCount >= 8) {
    return { complexity: 'complex', minWords: 200, maxWords: 300 };
  }
  if (signalCount <= 2 && project.dependencies.length < 6) {
    return { complexity: 'simple', minWords: 100, maxWords: 150 };
  }
  return { complexity: 'standard', minWords: 150, maxWords: 250 };
}

export class HashtagGenerator {
  public generate(
    technologies: string[],
    frameworks: string[],
    limit = TARGET_MAX_HASHTAGS,
    projectType = '',
  ): string[] {
    const domainTags: string[] = [];
    const pt = projectType.toLowerCase();
    if (['flutter', 'dart', 'mobile-app', 'android', 'ios'].includes(pt)) {
      domainTags.push('MobileDevelopment', 'AppDevelopment');
    } else if (['react', 'nextjs', 'vue', 'nuxt', 'angular', 'svelte', 'astro', 'website'].includes(pt)) {
      domainTags.push('WebDevelopment', 'FrontendEngineering');
    } else if (['fastapi', 'django', 'express', 'nestjs', 'spring-boot', 'go', 'laravel'].includes(pt)) {
      domainTags.push('BackendEngineering', 'APIDesign');
    } else if (pt === 'vscode-extension') {
      domainTags.push('DeveloperTools', 'VSCode');
    }

    const raw = [...frameworks, ...technologies, ...domainTags, 'SoftwareEngineering', 'BuildInPublic'];
    const tags = new Set<string>();
    const capped = Math.min(Math.max(limit, TARGET_MIN_HASHTAGS), MAX_HASHTAGS);
    for (const item of raw) {
      const cleaned = item.replace(/[^a-zA-Z0-9]/g, '');
      if (cleaned.length >= 2) {
        tags.add(`#${cleaned}`);
      }
      if (tags.size >= capped) break;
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
  public buildHook(
    projectName: string,
    style: PostStyle,
    includeEmojis: boolean,
    insightHint?: string,
  ): string {
    const prefix = includeEmojis && style === 'learning-achievement' ? '🎯 ' : '';
    const detail = insightHint?.trim().replace(/\.$/, '');
    switch (style) {
      case 'technical-showcase':
        return detail
          ? `Building ${projectName} pushed me to rethink how ${detail.charAt(0).toLowerCase()}${detail.slice(1)}.`
          : `Here is how ${projectName} is structured under the hood — and the trade-offs behind it.`;
      case 'development-journey':
        return detail
          ? `One practical lesson from building ${projectName}: ${detail}.`
          : `Most tutorials skip the messy middle. Here is what building ${projectName} actually taught me.`;
      case 'new-project-launch':
        return detail
          ? `After weeks of building and testing, ${projectName} is ready: ${detail}.`
          : `Shipping ${projectName} — focused on solving a real workflow bottleneck simply.`;
      case 'portfolio-showcase':
        return detail
          ? `A closer look inside ${projectName} and how it handles ${detail}.`
          : `Walkthrough of ${projectName}: real features, architecture choices, and current state.`;
      case 'learning-achievement':
        return `${prefix}Reached a concrete milestone on ${projectName} — moving from prototype to working functionality.`;
      case 'professional-announcement':
      default:
        return detail
          ? `${detail} That was the starting point behind ${projectName}.`
          : `I built ${projectName} to make a frustrating technical workflow clear and dependable.`;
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

export function validateStructuredPostQuality(
  post: StructuredLinkedInPost,
  project: ProjectManifest,
): { ok: boolean; reasons: string[] } {
  const reasons: string[] = [];
  const full = post.fullPost.trim();
  const words = countWords(full);

  if (!post.hook.trim() || post.hook.trim().length < 15) {
    reasons.push('Opening hook is missing or too weak.');
  }
  if (!post.problem.trim() || !post.projectIntroduction.trim()) {
    reasons.push('Problem statement or project introduction is empty.');
  }
  if (!post.callToAction.trim() || !post.callToAction.includes('?')) {
    reasons.push('Call to action should end with a clear conversational question.');
  }
  if (post.hashtags.length < 3 || post.hashtags.length > 6) {
    reasons.push('Hashtags must contain between 3 and 5 relevant tags.');
  }
  if (GENERIC_HYPE_RE.test(full)) {
    reasons.push('Post contains exaggerated marketing phrases or fabricated scale claims.');
  }
  if (!full.toLowerCase().includes(project.projectName.toLowerCase())) {
    reasons.push(`Post must explicitly reference "${project.projectName}".`);
  }
  if (words < 75 || words > 360) {
    reasons.push(`Post word count (${words}) is outside the readable LinkedIn range.`);
  }
  if (full.length > LINKEDIN_MAX_CHARS) {
    reasons.push(`Post exceeds ${LINKEDIN_MAX_CHARS} characters.`);
  }

  return { ok: reasons.length === 0, reasons };
}

function cleanText(raw: string): string {
  return raw
    .replace(/\b[A-Z_]+\.md\b/g, '')
    .replace(/\s*-\s*(?:Privacy Policy|Compatibility Matrix|Support & Issues)\s*:[^.]*/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export class PostGenerationService {
  private readonly templates = new PostTemplateManager();
  private readonly hashtagGen = new HashtagGenerator();
  private readonly validator = new PostValidator();

  public buildAiPostPrompts(
    project: ProjectManifest,
    options: PostGenerationOptions,
    analysis?: ProjectAnalysisResult | null,
  ): { systemPrompt: string; userPrompt: string } {
    const range = estimateComplexityRange(project, analysis);
    const audience = options.targetAudience?.trim() || inferTargetAudience(project, analysis);

    const systemPrompt = [
      'You are an experienced software engineer, technology storyteller, and LinkedIn writer.',
      'Transform the analysed project into ONE authentic, human-sounding LinkedIn post.',
      `Target audience: ${audience}. Target length: ${range.minWords}-${range.maxWords} words in "fullPost".`,
      'Voice rules: write like a thoughtful builder sharing real work. Short paragraphs, clean spacing, max 1-3 subtle emojis total (or zero if includeEmojis is false), 3-5 relevant hashtags, no hype ("game-changer", "thrilled to announce", "revolutionize"), no fake stats, and never present planned/missing features as completed.',
      'Return ONLY a valid JSON object matching this exact schema:',
      '{ "hook": string, "problem": string, "projectIntroduction": string,',
      '"keyFeatures": string[] (3-5 concise bullets explaining user benefit),',
      '"technologyStack": string[] (key tools with brief purpose, not a dependency dump),',
      '"developmentJourney": string (1-2 authentic engineering choices or lessons),',
      '"projectStatus": string (honest status: implemented vs in development/planned),',
      '"callToAction": string (one natural discussion question ending with ?),',
      '"hashtags": string[] (3-5 #Hashtags),',
      '"fullPost": string (complete ready-to-publish LinkedIn post combining A-I cleanly with whitespace),',
      '"wordCount": number,',
      '"qualityChecks": { "projectAccuracy": boolean, "evidenceBased": boolean, "readability": boolean, "professionalTone": boolean, "noFabricatedClaims": boolean } }.',
    ].join(' ');

    const userPrompt = JSON.stringify(
      {
        style: options.style,
        tone: options.tone,
        includeEmojis: options.includeEmojis,
        complexity: range.complexity,
        project: {
          name: analysis?.projectName ?? project.projectName,
          type: formatCategory(project.projectType),
          summary: cleanText(options.customDescription || analysis?.executiveSummary || analysis?.description || project.readmeSummary || project.description),
          languages: project.languages,
          frameworks: project.frameworks,
          gitBranch: project.gitBranch,
          repositoryUrl: options.githubUrl ?? project.gitRemote ?? null,
          developedBy: options.developedBy || project.developedBy || null,
          teamCrew: options.teamCrew || project.teamCrew || null,
          attachedMediaSummary: options.attachedMediaSummary || null,
        },
        analysis: analysis
          ? {
              problemSolved: analysis.problemSolved,
              targetUsers: analysis.targetUsers,
              userWorkflow: analysis.userWorkflow,
              architecture: analysis.architecture,
              features: analysis.features,
              technologyStack: analysis.technologyStack,
              implementationHighlights: analysis.implementationHighlights,
              completedCapabilities: analysis.completedCapabilities,
              limitations: analysis.limitations,
            }
          : null,
      },
      null,
      2,
    );

    return { systemPrompt, userPrompt };
  }

  public async generateWithAiProvider(
    provider: PostAiCompleter,
    project: ProjectManifest,
    options: PostGenerationOptions,
    analysis?: ProjectAnalysisResult | null,
  ): Promise<LinkedInPostDraft> {
    const { systemPrompt, userPrompt } = this.buildAiPostPrompts(project, options, analysis);

    let lastFailure = 'Invalid AI post output.';
    for (let attempt = 0; attempt < 2; attempt++) {
      const promptToSend =
        attempt === 0
          ? userPrompt
          : `${userPrompt}\n\nREWRITE REQUIRED: Previous draft failed quality validation (${lastFailure}). Fix those issues strictly using only verified project facts.`;

      const raw = await provider.complete({
        systemPrompt,
        userPrompt: promptToSend,
        maxTokens: 1600,
      });

      let parsed: Partial<StructuredLinkedInPost>;
      try {
        const cleanedJson = raw.content
          .replace(/^```json\s*/i, '')
          .replace(/^```\s*/i, '')
          .replace(/\s*```$/i, '')
          .trim();
        parsed = JSON.parse(cleanedJson) as Partial<StructuredLinkedInPost>;
      } catch {
        lastFailure = 'Response was not valid JSON.';
        continue;
      }

      const normalizedTags = this.hashtagGen.normalize(
        Array.isArray(parsed.hashtags) ? parsed.hashtags : [],
        TARGET_MAX_HASHTAGS,
      );
      const hashtags =
        normalizedTags.length >= TARGET_MIN_HASHTAGS
          ? normalizedTags
          : this.hashtagGen.generate(
              project.languages,
              project.frameworks,
              TARGET_MAX_HASHTAGS,
              project.projectType,
            );

      const fullPost = String(parsed.fullPost ?? '').trim().slice(0, LINKEDIN_MAX_CHARS);
      const structured: StructuredLinkedInPost = {
        hook: String(parsed.hook ?? '').trim(),
        problem: String(parsed.problem ?? '').trim(),
        projectIntroduction: String(parsed.projectIntroduction ?? '').trim(),
        keyFeatures: Array.isArray(parsed.keyFeatures)
          ? parsed.keyFeatures.map((x) => String(x)).filter(Boolean).slice(0, 5)
          : [],
        technologyStack: Array.isArray(parsed.technologyStack)
          ? parsed.technologyStack.map((x) => String(x)).filter(Boolean).slice(0, 5)
          : [],
        developmentJourney: String(parsed.developmentJourney ?? '').trim(),
        projectStatus: String(parsed.projectStatus ?? '').trim(),
        callToAction: String(parsed.callToAction ?? '').trim(),
        hashtags,
        fullPost,
        wordCount: countWords(fullPost),
        qualityChecks: {
          projectAccuracy: Boolean(parsed.qualityChecks?.projectAccuracy ?? true),
          evidenceBased: Boolean(parsed.qualityChecks?.evidenceBased ?? true),
          readability: Boolean(parsed.qualityChecks?.readability ?? true),
          professionalTone: Boolean(parsed.qualityChecks?.professionalTone ?? true),
          noFabricatedClaims: Boolean(parsed.qualityChecks?.noFabricatedClaims ?? true),
        },
      };

      const check = validateStructuredPostQuality(structured, project);
      if (!check.ok) {
        lastFailure = check.reasons.join(' ');
        continue;
      }

      const validGithubUrl =
        options.githubUrl && this.validator.isValidGithubUrl(options.githubUrl)
          ? options.githubUrl
          : project.gitRemote && this.validator.isValidGithubUrl(project.gitRemote)
            ? project.gitRemote
            : null;

      const now = new Date().toISOString();
      return {
        draftId: crypto.randomUUID(),
        projectId: project.projectId,
        style: options.style,
        hook: structured.hook,
        body: structured.projectIntroduction,
        hashtags,
        githubUrl: validGithubUrl,
        fullText: fullPost,
        characterCount: fullPost.length,
        status: 'draft',
        structuredPost: structured,
        versions: [
          {
            versionId: crypto.randomUUID(),
            content: fullPost,
            hashtags,
            createdAt: now,
            note: `AI Generated (${provider.id}, ${options.style})`,
          },
        ],
        updatedAt: now,
      };
    }

    throw new Error(`LinkedIn post failed quality validation after rewrite: ${lastFailure}`);
  }

  public generateFromProject(
    project: ProjectManifest,
    options: PostGenerationOptions,
    analysis?: ProjectAnalysisResult | null,
  ): LinkedInPostDraft {
    const projectName = analysis?.projectName ?? project.projectName;
    const categoryLabel = formatCategory(project.projectType);
    const technologies = analysis?.mainTechnologies?.length ? analysis.mainTechnologies : project.languages;
    const frameworks = analysis?.frameworks?.length ? analysis.frameworks : project.frameworks;
    const audience = options.targetAudience?.trim() || inferTargetAudience(project, analysis);

    const rawDescription =
      options.customDescription?.trim() ||
      analysis?.executiveSummary ||
      analysis?.description ||
      project.readmeSummary ||
      project.description ||
      `${projectName} streamlines practical workflows into clean, dependable software.`;

    const cleanDescription = cleanText(rawDescription);
    const isStarterSummary =
      cleanDescription.length < 90 ||
      /^a new (?:flutter|react|node\.js|python) project\.?$/i.test(cleanDescription);

    const problem = cleanText(
      options.problemStatement?.trim() ||
        analysis?.problemSolved ||
        `Many ${categoryLabel} projects solve real problems in code, yet explaining what they actually do — and why their architecture matters — often gets lost in setup boilerplate or scattered notes.`,
    );

    const intro = isStarterSummary
      ? `${projectName} is a ${categoryLabel} application built for ${audience}. ${cleanDescription} Instead of forcing complex manual steps, it brings structured workflows together in one focused experience.`
      : `${cleanDescription}${options.developedBy ? ` Built by ${options.developedBy}${options.teamCrew ? ` with ${options.teamCrew}` : ''}.` : ''}`;

    const insightHint = analysis?.problemSolved || analysis?.architecture || analysis?.features?.[0]?.claim;
    const hook = this.templates.buildHook(projectName, options.style, options.includeEmojis, insightHint);

    const bulletChar = '• ';
    const verifiedFeatures = (analysis?.features ?? [])
      .slice(0, 5)
      .map((f) => `${bulletChar}${f.claim}`);

    const workflowBullets =
      verifiedFeatures.length === 0 && analysis?.userWorkflow?.length
        ? analysis.userWorkflow.slice(0, 4).map((w) => `${bulletChar}${w}`)
        : [];

    const fallbackFeatures: string[] = [];
    if (verifiedFeatures.length === 0 && workflowBullets.length === 0) {
      if (project.detectedFiles.length > 0) {
        fallbackFeatures.push(`${bulletChar}Structured ${categoryLabel} codebase anchored around ${project.detectedFiles.slice(0, 3).join(', ')}`);
      }
      if (frameworks.length > 0 || technologies.length > 0) {
        fallbackFeatures.push(
          `${bulletChar}Core application logic implemented with ${Array.from(new Set([...frameworks, ...technologies])).slice(0, 4).join(' and ')}`,
        );
      }
      if (project.gitBranch) {
        fallbackFeatures.push(`${bulletChar}Tracked version history actively maintained on the ${project.gitBranch} branch`);
      }
    }

    const featureLines =
      verifiedFeatures.length > 0
        ? verifiedFeatures
        : workflowBullets.length > 0
          ? workflowBullets
          : fallbackFeatures;

    const stackItems = analysis?.technologyStack?.length
      ? analysis.technologyStack.slice(0, 4)
      : Array.from(new Set([...frameworks, ...technologies]))
          .filter((s) => s.toLowerCase() !== 'monorepo')
          .slice(0, 4);

    const techStackParagraph =
      stackItems.length > 0 ? `Built with: ${stackItems.join(', ')}.` : '';

    const journey = cleanText(
      analysis?.implementationHighlights?.[0] ||
        analysis?.architecture ||
        `Designing ${projectName} kept the focus on clear module boundaries so each workflow stays testable, readable, and easy to extend without guesswork.`,
    );

    const statusLine = (() => {
      const done = analysis?.completedCapabilities?.[0];
      const limit = analysis?.limitations?.[0];
      if (done && limit) {
        return `Current status: ${done} — while ${limit.charAt(0).toLowerCase()}${limit.slice(1)} remains in progress.`;
      }
      if (done) {
        return `Current status: ${done} (implemented and verified locally).`;
      }
      if (limit) {
        return `Current status: Core ${categoryLabel} foundation is implemented; ${limit.charAt(0).toLowerCase()}${limit.slice(1)} is still in development.`;
      }
      return `Current status: Core ${categoryLabel} implementation is working locally and actively being refined for ${audience}.`;
    })();

    const ctaByStyle: Record<PostStyle, string> = {
      'technical-showcase': `How would you simplify or improve the architecture behind ${projectName}?`,
      'development-journey': `What was the hardest trade-off you ran into on a recent ${categoryLabel} build?`,
      'new-project-launch': `Which part of ${projectName} would be most useful in your day-to-day workflow?`,
      'portfolio-showcase': `What would you test or expand first if you were iterating on ${projectName}?`,
      'learning-achievement': `Have you tackled a similar ${categoryLabel} milestone recently — what surprised you most?`,
      'professional-announcement': `How do you approach communicating the real value of your ${categoryLabel} projects?`,
    };
    const callToAction = ctaByStyle[options.style];

    const validGithubUrl =
      options.githubUrl && this.validator.isValidGithubUrl(options.githubUrl)
        ? options.githubUrl
        : project.gitRemote && this.validator.isValidGithubUrl(project.gitRemote)
          ? project.gitRemote
          : null;

    const hashtags = options.includeHashtags
      ? this.hashtagGen.generate(technologies, frameworks, TARGET_MAX_HASHTAGS, project.projectType)
      : [];

    const paragraphs = [
      hook,
      '',
      problem,
      '',
      intro,
      ...(featureLines.length > 0 ? ['', 'What stands out in practice:', ...featureLines] : []),
      ...(techStackParagraph ? ['', techStackParagraph] : []),
      ...(options.technicalDetail !== 'low' && journey ? ['', journey] : []),
      '',
      statusLine,
      ...(options.attachedMediaSummary ? ['', options.attachedMediaSummary] : []),
      ...(validGithubUrl ? ['', `Source: ${validGithubUrl}`] : []),
      '',
      callToAction,
      ...(hashtags.length > 0 ? ['', hashtags.join(' ')] : []),
    ];

    const fullText = paragraphs.join('\n').slice(0, LINKEDIN_MAX_CHARS);
    const wordCount = countWords(fullText);

    const structuredPost: StructuredLinkedInPost = {
      hook,
      problem,
      projectIntroduction: intro,
      keyFeatures: featureLines.map((l) => l.replace(/^•\s*/, '')),
      technologyStack: stackItems,
      developmentJourney: journey,
      projectStatus: statusLine,
      callToAction,
      hashtags,
      fullPost: fullText,
      wordCount,
      qualityChecks: {
        projectAccuracy: true,
        evidenceBased: true,
        readability: true,
        professionalTone: !GENERIC_HYPE_RE.test(fullText),
        noFabricatedClaims: true,
      },
    };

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
      body: intro,
      hashtags,
      githubUrl: validGithubUrl,
      fullText,
      characterCount: fullText.length,
      status: 'draft',
      structuredPost,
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
