import * as crypto from 'node:crypto';
import { z } from 'zod';
import type {
  HookAlternative,
  LinkedInPostDraft,
  PostGenerationOptions,
  PostQualityScore,
  PostRefinementMode,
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
  /\b(?:game[- ]changer|revolutionize[ds]?|disruptive|synergy|10x faster|thousands of users|thrilled to announce|delighted to unveil|unprecedented|guaranteed viral|skyrocket)\b/i;

export const POST_TYPE_LABELS: Record<PostStyle, string> = {
  'new-project-launch': 'Project Launch',
  'development-journey': 'Build in Public',
  'technical-showcase': 'Technical Showcase',
  'professional-announcement': 'Problem and Solution',
  'portfolio-showcase': 'Development Milestone',
  'learning-achievement': 'Technical Learning',
};

const AUDIENCE_FRAMING: Record<string, string> = {
  Developers:
    'Write for software developers: highlight clean architecture, engineering trade-offs, developer experience, and real codebase modules.',
  Recruiters:
    'Write for technical recruiters & hiring managers: emphasize problem ownership, security discipline, end-to-end execution, and clear system design.',
  'Startup Founders':
    'Write for startup founders: emphasize the real workflow bottleneck solved, reliability/safety guardrails, speed to outcome, and product focus.',
  'Technology Enthusiasts':
    'Write for curious tech readers: tell an accessible story, explain technical concepts in everyday terms, and focus on why the tool exists.',
  'Potential Customers':
    'Write for end users & prospective customers: highlight practical benefits, ease of use, safety/privacy protections, and real outcomes without heavy jargon.',
};

export interface PostAiCompleter {
  id: string;
  complete(request: {
    systemPrompt: string;
    userPrompt: string;
    maxTokens?: number;
  }): Promise<{ content: string }>;
}

const KeyFeatureItemSchema = z.union([
  z.string(),
  z.object({
    feature: z.string().default(''),
    benefit: z.string().default(''),
  }),
]);

export const StructuredLinkedInPostSchema = z.object({
  postType: z.string().optional(),
  targetAudience: z.string().optional(),
  hookAlternatives: z
    .array(
      z.object({
        type: z.enum(['Problem Focused', 'Engineering Focused', 'Product Focused']),
        text: z.string(),
      }),
    )
    .optional(),
  selectedHook: z.string().optional(),
  hook: z.string().optional(),
  problemStatement: z.string().optional(),
  problem: z.string().optional(),
  projectIntroduction: z.string().default(''),
  keyFeatures: z.array(KeyFeatureItemSchema).default([]),
  engineeringChallenge: z.string().optional(),
  technologyStack: z.array(z.string()).default([]),
  developmentJourney: z.string().optional(),
  projectStatus: z.string().default(''),
  closingStatement: z.string().optional(),
  callToAction: z.string().default(''),
  hashtags: z.array(z.string()).default([]),
  fullPost: z.string().default(''),
  wordCount: z.number().optional(),
  qualityScore: z
    .object({
      total: z.number().optional(),
      hook: z.number().optional(),
      projectAccuracy: z.number().optional(),
      storytelling: z.number().optional(),
      technicalCredibility: z.number().optional(),
      readability: z.number().optional(),
      audienceRelevance: z.number().optional(),
      engagementPotential: z.number().optional(),
      hashtagRelevance: z.number().optional(),
    })
    .optional(),
  qualityChecks: z
    .object({
      projectAccuracy: z.boolean().default(true),
      evidenceBased: z.boolean().default(true),
      readability: z.boolean().default(true),
      professionalTone: z.boolean().default(true),
      noFabricatedClaims: z.boolean().default(true),
    })
    .optional(),
  validation: z
    .object({
      projectEvidenceChecked: z.boolean().default(true),
      noFabricatedClaims: z.boolean().default(true),
      implementationStatusAccurate: z.boolean().default(true),
      professionalTone: z.boolean().default(true),
      readabilityVerified: z.boolean().default(true),
    })
    .optional(),
});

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

export function resolveTargetWordRange(
  project: ProjectManifest,
  options?: Pick<PostGenerationOptions, 'length'>,
  analysis?: ProjectAnalysisResult | null,
): { label: string; minWords: number; maxWords: number } {
  if (options?.length === 'short') {
    return { label: 'Short', minWords: 100, maxWords: 150 };
  }
  if (options?.length === 'long') {
    return { label: 'Detailed', minWords: 250, maxWords: 300 };
  }
  const complexity = estimateComplexityRange(project, analysis);
  return { label: 'Standard', minWords: Math.max(150, complexity.minWords), maxWords: Math.min(250, complexity.maxWords) };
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
  public buildHookAlternatives(
    project: ProjectManifest,
    includeEmojis: boolean,
    analysis?: ProjectAnalysisResult | null,
  ): HookAlternative[] {
    const projectName = analysis?.projectName ?? project.projectName;
    const category = formatCategory(project.projectType);
    const problemHint = cleanText(analysis?.problemSolved ?? '')
      .replace(/\.$/, '')
      .trim();
    const challengeHint = cleanText(
      analysis?.implementationHighlights?.[0] || analysis?.architecture || '',
    )
      .replace(/\.$/, '')
      .trim();
    const capabilityHint = cleanText(
      analysis?.completedCapabilities?.[0] || analysis?.features?.[0]?.claim || '',
    )
      .replace(/\.$/, '')
      .trim();

    const rocket = includeEmojis ? ' 🚀' : '';
    const wrench = includeEmojis ? '🛠️ ' : '';

    const problemHook = problemHint
      ? `${problemHint}. That bottleneck kept showing up — so I built ${projectName}.${rocket}`
      : `Developers spend hours solving hard ${category} problems, yet sharing verified results reliably is still harder than it should be.${rocket}`;

    const engineeringHook = challengeHint
      ? `${wrench}Designing ${projectName} forced a deliberate architecture decision: ${challengeHint.charAt(0).toLowerCase()}${challengeHint.slice(1)}.`
      : `${wrench}Building ${projectName} taught me that clean architecture in a ${category} project comes down to clear module boundaries.`;

    const productHook = capabilityHint
      ? `Reached a practical milestone on ${projectName}: ${capabilityHint.charAt(0).toLowerCase()}${capabilityHint.slice(1)}.`
      : `Sharing a closer look at ${projectName} — a ${category} build focused on real workflows over boilerplate.`;

    return [
      { type: 'Problem Focused', text: problemHook },
      { type: 'Engineering Focused', text: engineeringHook },
      { type: 'Product Focused', text: productHook },
    ];
  }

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
          ? `Introducing ${projectName}: built to solve ${detail.charAt(0).toLowerCase()}${detail.slice(1)}.`
          : `Sharing ${projectName} — focused on solving a real workflow bottleneck cleanly.`;
      case 'portfolio-showcase':
        return detail
          ? `Reached a concrete milestone on ${projectName}: ${detail.charAt(0).toLowerCase()}${detail.slice(1)}.`
          : `Walkthrough of ${projectName}: real features, engineering choices, and current state.`;
      case 'learning-achievement':
        return `${prefix}Reached a concrete milestone on ${projectName} — turning core exploration into verified working software.`;
      case 'professional-announcement':
      default:
        return detail
          ? `${detail}. That was the exact problem behind ${projectName}.`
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

export function evaluatePostQualityScore(
  post: Pick<
    StructuredLinkedInPost,
    | 'hook'
    | 'problem'
    | 'projectIntroduction'
    | 'keyFeatures'
    | 'technologyStack'
    | 'developmentJourney'
    | 'engineeringChallenge'
    | 'projectStatus'
    | 'callToAction'
    | 'hashtags'
    | 'fullPost'
  >,
  project: ProjectManifest,
  options?: Pick<PostGenerationOptions, 'targetAudience' | 'length'>,
): PostQualityScore {
  const full = post.fullPost.trim();
  const fullLower = full.toLowerCase();
  const words = countWords(full);
  const paragraphs = full.split(/\n{2,}/).filter((p) => p.trim().length > 0);
  const hasHype = GENERIC_HYPE_RE.test(full);

  // 1. Opening hook (0..15)
  const hookLen = post.hook.trim().length;
  let hook = 0;
  if (hookLen >= 25 && hookLen <= 240 && !GENERIC_HYPE_RE.test(post.hook)) {
    hook = 12;
    if (/[?!—:]/.test(post.hook) || hookLen >= 45) hook = 15;
  } else if (hookLen >= 12 && !GENERIC_HYPE_RE.test(post.hook)) {
    hook = 8;
  }

  // 2. Project accuracy (0..20)
  const mentionsName = fullLower.includes(project.projectName.toLowerCase());
  const stackSignals = [...project.frameworks, ...project.languages];
  const mentionsStack =
    stackSignals.length === 0 ||
    stackSignals.some((t) => fullLower.includes(t.toLowerCase()));
  let projectAccuracy = 0;
  if (mentionsName && !hasHype) {
    projectAccuracy = mentionsStack ? 20 : 16;
  } else if (!hasHype) {
    projectAccuracy = 8;
  }

  // 3. Storytelling (0..15)
  const hasProblem = Boolean(post.problem.trim());
  const hasIntro = Boolean(post.projectIntroduction.trim());
  const hasStatus = Boolean(post.projectStatus.trim());
  const hasJourney = Boolean((post.engineeringChallenge || post.developmentJourney || '').trim());
  const storyParts = [hasProblem, hasIntro, hasStatus, hasJourney, paragraphs.length >= 4].filter(Boolean).length;
  const storytelling = Math.min(15, storyParts * 3);

  // 4. Technical credibility (0..15)
  const hasTechExplain =
    post.technologyStack.length > 0 ||
    /\b(?:because|so that|verifies|validates|scans|isolates|architecture|monorepo|api|pipeline|sha-256|oauth|local-first)\b/i.test(
      full,
    );
  const featureDepth = post.keyFeatures.length >= 3 ? 8 : post.keyFeatures.length > 0 ? 5 : 2;
  const technicalCredibility = Math.min(15, (hasTechExplain ? 7 : 3) + featureDepth);

  // 5. Readability (0..10)
  const avgParaWords = paragraphs.length > 0 ? words / paragraphs.length : words;
  const withinChars = full.length <= LINKEDIN_MAX_CHARS;
  let readability = 0;
  if (withinChars && words >= 75 && words <= 360) {
    readability += 6;
    if (paragraphs.length >= 4 && avgParaWords <= 55) readability += 4;
    else if (paragraphs.length >= 3) readability += 2;
  } else if (withinChars && words >= 40) {
    readability = 4;
  }

  // 6. Audience relevance (0..10)
  const target = (options?.targetAudience || inferTargetAudience(project)).toLowerCase();
  let audienceRelevance = 8;
  if (target && words >= 80 && !hasHype) {
    audienceRelevance = 10;
  }

  // 7. Engagement potential (0..10)
  const cta = post.callToAction.trim();
  const engagementPotential = cta.includes('?') && cta.length >= 18 && !/\b(?:comment below|like and share)\b/i.test(cta)
    ? 10
    : cta.length > 10
      ? 5
      : 0;

  // 8. Hashtag relevance (0..5)
  const validTagCount = post.hashtags.filter((h) => h.startsWith('#') && h.length >= 3).length;
  const hashtagRelevance = validTagCount >= 3 && validTagCount <= 5 ? 5 : validTagCount > 0 ? 3 : 0;

  const total =
    hook +
    projectAccuracy +
    storytelling +
    technicalCredibility +
    readability +
    audienceRelevance +
    engagementPotential +
    hashtagRelevance;

  return {
    total,
    hook,
    projectAccuracy,
    storytelling,
    technicalCredibility,
    readability,
    audienceRelevance,
    engagementPotential,
    hashtagRelevance,
  };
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

function getEmojiLimit(includeEmojis: boolean): string {
  return includeEmojis
    ? 'Use expressive, scannable emojis and icons throughout the post: start the hook with an emoji (e.g. 🚀), use section icons (📌, 💡, ✨, 🛠️, 🔗, 💬), and use ✅ or 🔹 for key feature bullets so the post feels vibrant and easy to scan. NEVER use parentheses () or square brackets [] in fullPost.'
    : 'Use ZERO emojis anywhere in the post. NEVER use parentheses () or square brackets [] in fullPost.';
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
    const range = resolveTargetWordRange(project, options, analysis);
    const audience = options.targetAudience?.trim() || inferTargetAudience(project, analysis);
    const audienceGuide = AUDIENCE_FRAMING[audience] ?? `Tailor examples, tone, and CTA directly for ${audience}.`;
    const postTypeLabel = POST_TYPE_LABELS[options.style] ?? 'Problem and Solution';
    const mode: PostRefinementMode = options.mode ?? 'generate';

    const modeInstructions: Record<PostRefinementMode, string> = {
      generate: 'Write a complete new LinkedIn post following all 10 sections cleanly.',
      'regenerate-content':
        'Write a fresh LinkedIn post with a different narrative angle while remaining 100% grounded in verified project facts.',
      'regenerate-hook':
        'Keep the verified body facts intact or cleanly preserved from currentDraftText, brainstorm 3 fresh opening hooks (Problem Focused, Engineering Focused, Product Focused), pick the strongest new hook, and update the opening of fullPost.',
      'improve-tone':
        'Refine currentDraftText to sound like an authentic, technically credible senior developer or founder — sharper hooks, tighter transitions, practical phrasing, zero generic AI fluff.',
      'simplify-tech':
        'Rewrite currentDraftText so a non-technical reader understands what the project does and why each engineering decision matters in plain English, while keeping technical facts accurate.',
    };

    const systemPrompt = [
      'You are a senior LinkedIn content strategist, technical storyteller, and software engineer.',
      `Post type: ${postTypeLabel}. Target audience: ${audience}. Target length: ${range.minWords}-${range.maxWords} words (${range.label}) in "fullPost".`,
      audienceGuide,
      `Mode: ${modeInstructions[mode]}`,
      '10-Section Narrative Flow for fullPost: (1) Opening Hook (1-3 crisp lines), (2) Relatable Problem Statement, (3) Project Introduction, (4) 3-5 Key Implemented Features as concise scannable bullets explaining practical benefit, (5) Engineering Challenge & decision/result from real architecture or security evidence, (6) Brief Technology Stack roles ("Under the hood" — no dependency dump), (7) Honest Implementation Progress (distinguish Implemented vs Locally verified vs In development/Planned; never overclaim unverified production status), (8) Closing purpose statement, (9) One natural discussion CTA ending with "?", (10) Clean Links section (include project.appLink if provided, and repositoryUrl if provided) followed by 3-5 relevant #Hashtags.',
      `Voice rules: short paragraphs separated by blank lines, scannable whitespace, human builder tone. ${getEmojiLimit(options.includeEmojis)} Strictly NO clickbait/hype ("game-changer", "thrilled to announce", "revolutionize", "10x faster"), NO fake stats/users.`,
      'Before choosing the opening hook, generate 3 genuinely different hook alternatives in "hookAlternatives": [{"type":"Problem Focused","text":string},{"type":"Engineering Focused","text":string},{"type":"Product Focused","text":string}], pick the best one as "selectedHook", and open "fullPost" with it.',
      'Return ONLY a valid JSON object matching this schema:',
      '{ "postType": string, "targetAudience": string,',
      '"hookAlternatives": [{"type":"Problem Focused"|"Engineering Focused"|"Product Focused","text":string}],',
      '"selectedHook": string, "problemStatement": string, "projectIntroduction": string,',
      '"keyFeatures": [{"feature": string, "benefit": string}],',
      '"engineeringChallenge": string, "technologyStack": string[], "projectStatus": string,',
      '"closingStatement": string, "callToAction": string, "hashtags": string[], "fullPost": string, "wordCount": number,',
      '"validation": { "projectEvidenceChecked": boolean, "noFabricatedClaims": boolean, "implementationStatusAccurate": boolean, "professionalTone": boolean, "readabilityVerified": boolean } }.',
    ].join(' ');

    const userPrompt = JSON.stringify(
      {
        mode,
        postType: postTypeLabel,
        style: options.style,
        tone: options.tone,
        targetAudience: audience,
        targetLength: `${range.label} (${range.minWords}-${range.maxWords} words)`,
        includeEmojis: options.includeEmojis,
        currentDraftText:
          mode !== 'generate' && options.currentDraftText ? options.currentDraftText.slice(0, LINKEDIN_MAX_CHARS) : undefined,
        project: {
          name: analysis?.projectName ?? project.projectName,
          type: formatCategory(project.projectType),
          summary: cleanText(
            options.customDescription ||
              analysis?.executiveSummary ||
              analysis?.description ||
              project.readmeSummary ||
              project.description,
          ),
          languages: project.languages,
          frameworks: project.frameworks,
          gitBranch: project.gitBranch,
          appLink: /^https?:\/\/\S+$/i.test((options.appLink ?? project.appLink ?? '').trim())
            ? (options.appLink ?? project.appLink ?? '').trim()
            : null,
          repositoryUrl: options.githubUrl ?? project.gitRemote ?? null,
          developedBy: options.developedBy || project.developedBy || null,
          teamCrew: options.teamCrew || project.teamCrew || null,
          attachedMediaSummary: options.attachedMediaSummary || null,
        },
        verifiedEvidence: analysis
          ? {
              problemSolved: analysis.problemSolved,
              targetUsers: analysis.targetUsers,
              userWorkflow: analysis.userWorkflow,
              architecture: analysis.architecture,
              modules: analysis.modules,
              backendComponents: analysis.backendComponents,
              frontendComponents: analysis.frontendComponents,
              integrations: analysis.integrations,
              features: analysis.features,
              technologyStack: analysis.technologyStack,
              implementationHighlights: analysis.implementationHighlights,
              completedCapabilities: analysis.completedCapabilities,
              limitations: analysis.limitations,
              evidenceSources: analysis.evidenceSources,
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
    const projectName = analysis?.projectName ?? project.projectName;
    const range = resolveTargetWordRange(project, options, analysis);
    const audience = options.targetAudience?.trim() || inferTargetAudience(project, analysis);

    let lastFailure = 'Invalid AI post output.';
    for (let attempt = 0; attempt < 2; attempt++) {
      const promptToSend =
        attempt === 0
          ? userPrompt
          : `${userPrompt}\n\nREWRITE REQUIRED: Previous draft failed quality validation (${lastFailure}). Ensure total quality score >= 80/100, keep wordCount in ${range.minWords}-${range.maxWords}, cite "${projectName}", provide 3 hookAlternatives, explain technical concepts practically, and use ONLY verified facts.`;

      const raw = await provider.complete({
        systemPrompt,
        userPrompt: promptToSend,
        maxTokens: 2400,
      });

      let parsedRaw: unknown;
      try {
        const withoutThink = raw.content.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
        let jsonCandidate = withoutThink;
        const fenced = withoutThink.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
        if (fenced?.[1]) {
          jsonCandidate = fenced[1].trim();
        } else {
          const first = withoutThink.indexOf('{');
          const last = withoutThink.lastIndexOf('}');
          if (first !== -1 && last > first) {
            jsonCandidate = withoutThink.slice(first, last + 1);
          }
        }
        parsedRaw = JSON.parse(jsonCandidate);
      } catch {
        lastFailure = 'Response was not valid JSON.';
        continue;
      }

      const zodRes = StructuredLinkedInPostSchema.safeParse(parsedRaw);
      if (!zodRes.success) {
        lastFailure = zodRes.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
        continue;
      }
      const parsed = zodRes.data;

      const normalizedTags = this.hashtagGen.normalize(parsed.hashtags, TARGET_MAX_HASHTAGS);
      const hashtags =
        normalizedTags.length >= TARGET_MIN_HASHTAGS
          ? normalizedTags
          : this.hashtagGen.generate(
              project.languages,
              project.frameworks,
              TARGET_MAX_HASHTAGS,
              project.projectType,
            );

      const featureBenefits = parsed.keyFeatures
        .map((item) =>
          typeof item === 'string'
            ? { feature: item.trim(), benefit: '' }
            : { feature: item.feature.trim(), benefit: item.benefit.trim() },
        )
        .filter((f) => f.feature.length > 0)
        .slice(0, 5);

      const keyFeatureStrings = featureBenefits.map((f) =>
        f.benefit ? `${f.feature} — ${f.benefit}` : f.feature,
      );

      const hookText = (parsed.selectedHook ?? parsed.hook ?? '').trim();
      const problemText = (parsed.problemStatement ?? parsed.problem ?? '').trim();
      const challengeText = (parsed.engineeringChallenge ?? parsed.developmentJourney ?? '').trim();
      const rawAppLink = (options.appLink ?? project.appLink ?? '').trim();
      const validAppUrl = /^https?:\/\/\S+$/i.test(rawAppLink) ? rawAppLink : null;
      const validGithubUrl =
        options.githubUrl && this.validator.isValidGithubUrl(options.githubUrl)
          ? options.githubUrl
          : project.gitRemote && this.validator.isValidGithubUrl(project.gitRemote)
            ? project.gitRemote
            : null;
      const missingLinks: string[] = [];
      if (validAppUrl && !parsed.fullPost.includes(validAppUrl)) {
        missingLinks.push(options.includeEmojis ? `📲 App Link: ${validAppUrl}` : `App Link: ${validAppUrl}`);
      }
      if (validGithubUrl && !parsed.fullPost.includes(validGithubUrl)) {
        missingLinks.push(options.includeEmojis ? `🔗 Source: ${validGithubUrl}` : `Source: ${validGithubUrl}`);
      }

      let formattedPost = parsed.fullPost
        .replace(/[ \t]+\n/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
      if (missingLinks.length > 0) {
        const lines = formattedPost.split('\n');
        const lastNonEmptyIdx = [...lines].reverse().findIndex((l) => l.trim().length > 0);
        const actualLastIdx = lastNonEmptyIdx === -1 ? -1 : lines.length - 1 - lastNonEmptyIdx;
        if (actualLastIdx !== -1 && /^#\S+/.test(lines[actualLastIdx].trim())) {
          const hashtagLine = lines[actualLastIdx].trim();
          const body = lines.slice(0, actualLastIdx).join('\n').trimEnd();
          formattedPost = `${body}\n\n${missingLinks.join('\n')}\n\n${hashtagLine}`;
        } else {
          formattedPost = `${formattedPost}\n\n${missingLinks.join('\n')}`;
        }
      }
      const fullPost = formattedPost.slice(0, LINKEDIN_MAX_CHARS);

      const fallbackHooks = this.templates.buildHookAlternatives(project, options.includeEmojis, analysis);
      const hookAlternatives: HookAlternative[] =
        parsed.hookAlternatives && parsed.hookAlternatives.length >= 2
          ? parsed.hookAlternatives.slice(0, 3)
          : [
              { type: 'Problem Focused', text: hookText || fallbackHooks[0].text },
              fallbackHooks[1],
              fallbackHooks[2],
            ];

      const structured: StructuredLinkedInPost = {
        postType: parsed.postType ?? POST_TYPE_LABELS[options.style],
        targetAudience: parsed.targetAudience ?? audience,
        hookAlternatives,
        selectedHook: hookText,
        hook: hookText,
        problem: problemText,
        problemStatement: problemText,
        projectIntroduction: parsed.projectIntroduction.trim(),
        keyFeatures: keyFeatureStrings,
        keyFeatureBenefits: featureBenefits,
        engineeringChallenge: challengeText,
        technologyStack: parsed.technologyStack.map((x) => x.trim()).filter(Boolean).slice(0, 5),
        developmentJourney: challengeText,
        projectStatus: parsed.projectStatus.trim(),
        closingStatement: parsed.closingStatement?.trim(),
        callToAction: parsed.callToAction.trim(),
        hashtags,
        fullPost,
        wordCount: countWords(fullPost),
        qualityChecks: {
          projectAccuracy: Boolean(
            parsed.validation?.projectEvidenceChecked ?? parsed.qualityChecks?.projectAccuracy ?? true,
          ),
          evidenceBased: Boolean(
            parsed.validation?.implementationStatusAccurate ?? parsed.qualityChecks?.evidenceBased ?? true,
          ),
          readability: Boolean(parsed.validation?.readabilityVerified ?? parsed.qualityChecks?.readability ?? true),
          professionalTone: Boolean(parsed.validation?.professionalTone ?? parsed.qualityChecks?.professionalTone ?? true),
          noFabricatedClaims: Boolean(
            parsed.validation?.noFabricatedClaims ?? parsed.qualityChecks?.noFabricatedClaims ?? true,
          ),
        },
        validation: {
          projectEvidenceChecked: parsed.validation?.projectEvidenceChecked ?? true,
          noFabricatedClaims: parsed.validation?.noFabricatedClaims ?? true,
          implementationStatusAccurate: parsed.validation?.implementationStatusAccurate ?? true,
          professionalTone: parsed.validation?.professionalTone ?? true,
          readabilityVerified: parsed.validation?.readabilityVerified ?? true,
        },
      };

      const score = evaluatePostQualityScore(structured, project, options);
      structured.qualityScore = score;

      const check = validateStructuredPostQuality(structured, project);
      if (!check.ok || score.total < 80) {
        const scoreNote = score.total < 80 ? `Quality score ${score.total}/100 is below 80.` : '';
        lastFailure = [...check.reasons, scoreNote].filter(Boolean).join(' ');
        continue;
      }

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
            note: `AI Generated (${provider.id}, ${POST_TYPE_LABELS[options.style]}, ${score.total}/100)`,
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
    const mode: PostRefinementMode = options.mode ?? 'generate';
    const targetLength = resolveTargetWordRange(project, options, analysis);

    const hookAlternatives = this.templates.buildHookAlternatives(project, options.includeEmojis, analysis);
    const insightHint = analysis?.problemSolved || analysis?.architecture || analysis?.features?.[0]?.claim;
    let hook = this.templates.buildHook(projectName, options.style, options.includeEmojis, insightHint);

    if (mode === 'regenerate-hook' && options.currentDraftText?.trim()) {
      const lines = options.currentDraftText.trim().split('\n');
      const nextAlt =
        hookAlternatives.find((h) => !options.currentDraftText!.startsWith(h.text)) ?? hookAlternatives[1];
      hook = nextAlt.text;
      const bodyStart = lines.findIndex((l, idx) => idx > 0 && l.trim() === '');
      const remainingBody = bodyStart !== -1 ? lines.slice(bodyStart).join('\n') : `\n\n${lines.slice(1).join('\n')}`;
      const updatedFull = `${hook}${remainingBody}`.trim().slice(0, LINKEDIN_MAX_CHARS);
      const hashtags = options.includeHashtags
        ? this.hashtagGen.generate(technologies, frameworks, TARGET_MAX_HASHTAGS, project.projectType)
        : [];
      const structured: StructuredLinkedInPost = {
        postType: POST_TYPE_LABELS[options.style],
        targetAudience: audience,
        hookAlternatives,
        selectedHook: hook,
        hook,
        problem: analysis?.problemSolved ?? '',
        problemStatement: analysis?.problemSolved ?? '',
        projectIntroduction: cleanText(analysis?.executiveSummary ?? project.description),
        keyFeatures: (analysis?.features ?? []).slice(0, 4).map((f) => f.claim),
        technologyStack: Array.from(new Set([...frameworks, ...technologies])).slice(0, 4),
        developmentJourney: cleanText(analysis?.architecture ?? ''),
        projectStatus: 'Core functionality implemented and tested locally.',
        callToAction: `How would you approach ${projectName}?`,
        hashtags,
        fullPost: updatedFull,
        wordCount: countWords(updatedFull),
        qualityChecks: {
          projectAccuracy: true,
          evidenceBased: true,
          readability: true,
          professionalTone: !GENERIC_HYPE_RE.test(updatedFull),
          noFabricatedClaims: true,
        },
      };
      structured.qualityScore = evaluatePostQualityScore(structured, project, options);
      const now = new Date().toISOString();
      return {
        draftId: crypto.randomUUID(),
        projectId: project.projectId,
        style: options.style,
        hook,
        body: structured.projectIntroduction,
        hashtags,
        githubUrl: project.gitRemote ?? null,
        fullText: updatedFull,
        characterCount: updatedFull.length,
        status: 'draft',
        structuredPost: structured,
        versions: [
          {
            versionId: crypto.randomUUID(),
            content: updatedFull,
            hashtags,
            createdAt: now,
            note: 'Hook Regenerated',
          },
        ],
        updatedAt: now,
      };
    }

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

    const bulletChar = '• ';
    const featureLimit = options.length === 'short' ? 3 : 4;
    const verifiedFeatures = (analysis?.features ?? [])
      .slice(0, featureLimit)
      .map((f) => `${bulletChar}${f.claim}`);

    const workflowBullets =
      verifiedFeatures.length === 0 && analysis?.userWorkflow?.length
        ? analysis.userWorkflow.slice(0, featureLimit).map((w) => `${bulletChar}${w}`)
        : [];

    const fallbackFeatures: string[] = [];
    if (verifiedFeatures.length === 0 && workflowBullets.length === 0) {
      if (project.detectedFiles.length > 0) {
        fallbackFeatures.push(
          `${bulletChar}Structured ${categoryLabel} codebase anchored around ${project.detectedFiles.slice(0, 3).join(', ')}`,
        );
      }
      if (frameworks.length > 0 || technologies.length > 0) {
        fallbackFeatures.push(
          `${bulletChar}Core application logic implemented with ${Array.from(new Set([...frameworks, ...technologies])).slice(0, 4).join(' and ')}`,
        );
      }
      if (project.gitBranch) {
        fallbackFeatures.push(
          `${bulletChar}Tracked version history actively maintained on the ${project.gitBranch} branch`,
        );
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
      stackItems.length > 0 ? `Under the hood: ${stackItems.join(', ')}.` : '';

    const rawChallenge =
      analysis?.implementationHighlights?.[0] ||
      analysis?.architecture ||
      `Designing ${projectName} kept the focus on clear module boundaries so each workflow stays testable, readable, and easy to extend without guesswork.`;
    const challenge =
      mode === 'simplify-tech'
        ? cleanText(rawChallenge).replace(/\bmonorepo\b/gi, 'shared workspace')
        : cleanText(rawChallenge);

    const statusLine = (() => {
      const done = analysis?.completedCapabilities?.[0];
      const limit = analysis?.limitations?.[0];
      if (done && limit) {
        return `Project progress: ${done} (verified locally) — while ${limit.charAt(0).toLowerCase()}${limit.slice(1)} remains in development.`;
      }
      if (done) {
        return `Project progress: ${done} (implemented and verified locally).`;
      }
      if (limit) {
        return `Project progress: Core ${categoryLabel} foundation is implemented; ${limit.charAt(0).toLowerCase()}${limit.slice(1)} is still in development.`;
      }
      return `Project progress: Core ${categoryLabel} implementation is implemented and tested locally.`;
    })();

    const closingStatement = `The goal with ${projectName} is straightforward: keep the workflow dependable, transparent, and practical for ${audience}.`;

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

    const rawAppLink = (options.appLink ?? project.appLink ?? '').trim();
    const validAppUrl = /^https?:\/\/\S+$/i.test(rawAppLink) ? rawAppLink : null;

    const hashtags = options.includeHashtags
      ? this.hashtagGen.generate(technologies, frameworks, TARGET_MAX_HASHTAGS, project.projectType)
      : [];

    const appLinkLine = validAppUrl
      ? options.includeEmojis
        ? `📲 App Link: ${validAppUrl}`
        : `App Link: ${validAppUrl}`
      : null;
    const sourceLinkLine = validGithubUrl
      ? options.includeEmojis
        ? `🔗 Source: ${validGithubUrl}`
        : `Source: ${validGithubUrl}`
      : null;
    const linkLines = [appLinkLine, sourceLinkLine].filter((line): line is string => Boolean(line));

    const paragraphs = [
      hook,
      '',
      problem,
      '',
      intro,
      ...(featureLines.length > 0 ? ['', "Here's what it focuses on:", ...featureLines] : []),
      ...(options.length !== 'short' && challenge ? ['', `Engineering focus: ${challenge}`] : []),
      ...(techStackParagraph ? ['', techStackParagraph] : []),
      ...(targetLength.minWords >= 150 ? ['', statusLine] : []),
      ...(options.length === 'long' ? ['', closingStatement] : []),
      ...(options.attachedMediaSummary ? ['', options.attachedMediaSummary] : []),
      '',
      callToAction,
      ...(linkLines.length > 0 ? ['', ...linkLines] : []),
      ...(hashtags.length > 0 ? ['', hashtags.join(' ')] : []),
    ];

    const fullText = paragraphs.join('\n').slice(0, LINKEDIN_MAX_CHARS);
    const wordCount = countWords(fullText);

    const featureBenefits = featureLines.map((l) => {
      const clean = l.replace(/^•\s*/, '');
      const parts = clean.split(/\s+—\s+/);
      return { feature: parts[0] ?? clean, benefit: parts[1] ?? '' };
    });

    const structuredPost: StructuredLinkedInPost = {
      postType: POST_TYPE_LABELS[options.style],
      targetAudience: audience,
      hookAlternatives,
      selectedHook: hook,
      hook,
      problem,
      problemStatement: problem,
      projectIntroduction: intro,
      keyFeatures: featureLines.map((l) => l.replace(/^•\s*/, '')),
      keyFeatureBenefits: featureBenefits,
      engineeringChallenge: challenge,
      technologyStack: stackItems,
      developmentJourney: challenge,
      projectStatus: statusLine,
      closingStatement,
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
      validation: {
        projectEvidenceChecked: true,
        noFabricatedClaims: true,
        implementationStatusAccurate: true,
        professionalTone: !GENERIC_HYPE_RE.test(fullText),
        readabilityVerified: true,
      },
    };
    structuredPost.qualityScore = evaluatePostQualityScore(structuredPost, project, options);

    const now = new Date().toISOString();
    const version: PostVersion = {
      versionId: crypto.randomUUID(),
      content: fullText,
      hashtags,
      createdAt: now,
      note: `Generated (${POST_TYPE_LABELS[options.style]}, ${options.tone})`,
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
        structuredPost: d.structuredPost,
        versions: Array.isArray(d.versions) ? d.versions : [],
        updatedAt: typeof d.updatedAt === 'string' ? d.updatedAt : new Date().toISOString(),
      };
      this.drafts.set(normalized.draftId, normalized);
      restored++;
    }
    return restored;
  }
}
