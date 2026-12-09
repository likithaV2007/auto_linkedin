import { describe, expect, it, vi } from 'vitest';
import {
  countCharacters,
  DraftManager,
  estimateComplexityRange,
  HashtagGenerator,
  inferTargetAudience,
  LINKEDIN_MAX_CHARS,
  MAX_HASHTAGS,
  PostGenerationService,
  PostValidator,
  validateStructuredPostQuality,
} from '@dev2linkedin/content-generator';
import type { PostStyle, ProjectManifest } from '@dev2linkedin/shared-types';

const sampleProject: ProjectManifest = {
  projectId: 'p1',
  workspaceId: 'w1',
  projectName: 'Dev2LinkedIn',
  projectType: 'react',
  languages: ['TypeScript'],
  frameworks: ['React', 'Tailwind'],
  dependencies: ['react'],
  description: 'IDE extension for developer storytelling.',
  readmeSummary: 'Turns verified project milestones into LinkedIn drafts.',
  gitBranch: 'main',
  gitRemote: 'https://github.com/acme/dev2linkedin',
  projectRootReference: '.',
  detectedFiles: ['package.json'],
  confidence: 95,
  warnings: [],
};

describe('LinkedIn Content Generator (Milestone 06)', () => {
  it('generates drafts for all 6 post styles without exceeding LinkedIn limits', () => {
    const gen = new PostGenerationService();
    const styles: PostStyle[] = [
      'professional-announcement',
      'technical-showcase',
      'development-journey',
      'new-project-launch',
      'portfolio-showcase',
      'learning-achievement',
    ];

    for (const style of styles) {
      const draft = gen.generateFromProject(sampleProject, {
        style,
        tone: 'professional',
        length: 'medium',
        language: 'en',
        includeHashtags: true,
        includeEmojis: true,
        technicalDetail: 'medium',
      });
      expect(draft.status).toBe('draft');
      expect(draft.fullText).toContain('Dev2LinkedIn');
      expect(countCharacters(draft.fullText).withinLimit).toBe(true);
      expect(draft.hashtags.length).toBeLessThanOrEqual(MAX_HASHTAGS);
    }
  });

  it('validates GitHub links, hashtag limits, and draft version history', () => {
    const validator = new PostValidator();
    expect(validator.isValidGithubUrl('https://github.com/acme/repo')).toBe(true);
    expect(validator.isValidGithubUrl('https://evil.example.com/repo')).toBe(false);

    const hashGen = new HashtagGenerator();
    expect(hashGen.normalize(['#ts', '#react', '#a', '#b', '#c', '#d', '#e'])).toHaveLength(
      MAX_HASHTAGS,
    );

    const tooLong = 'x'.repeat(LINKEDIN_MAX_CHARS + 10);
    expect(validator.validateDraft({ fullText: tooLong, hashtags: [], githubUrl: null }).valid).toBe(false);

    const drafts = new DraftManager();
    const gen = new PostGenerationService();
    const initial = drafts.save(
      gen.generateFromProject(sampleProject, {
        style: 'technical-showcase',
        tone: 'technical',
        length: 'medium',
        language: 'en',
        includeHashtags: true,
        includeEmojis: false,
        technicalDetail: 'high',
      }),
    );

    const edited = drafts.updateContent(initial.draftId, 'Updated caption', ['#TypeScript']);
    expect(edited?.versions).toHaveLength(2);

    const requested = drafts.requestApproval(initial.draftId);
    expect(requested?.status).toBe('pending-approval');
  });

  it('expands minimal Flutter mobile app descriptions past 500 characters', () => {
    const gen = new PostGenerationService();
    const flutterDraft = gen.generateFromProject(
      {
        ...sampleProject,
        projectName: 'CholaCabsApp',
        projectType: 'flutter',
        languages: ['Dart'],
        frameworks: ['Flutter'],
        description: 'A new Flutter project.',
        readmeSummary: 'A new Flutter project.',
      },
      {
        style: 'professional-announcement',
        tone: 'professional',
        length: 'medium',
        language: 'en',
        includeHashtags: true,
        includeEmojis: true,
        technicalDetail: 'medium',
      },
    );
    expect(flutterDraft.fullText.length).toBeGreaterThan(500);
    expect(flutterDraft.structuredPost?.callToAction).toContain('?');
    expect(flutterDraft.hashtags.length).toBeGreaterThanOrEqual(3);
    expect(flutterDraft.hashtags.length).toBeLessThanOrEqual(5);
    expect(flutterDraft.fullText).not.toContain('📌 Project:');
  });

  it('generates structured LinkedIn posts via AI provider and rejects clickbait/hype drafts', async () => {
    const gen = new PostGenerationService();
    const hypeDraft = {
      hook: 'I am thrilled to announce a revolutionary game-changer!',
      problem: 'Workflows are hard.',
      projectIntroduction: 'Dev2LinkedIn fixes everything.',
      keyFeatures: ['Fast automation'],
      technologyStack: ['TypeScript'],
      developmentJourney: 'Built cleanly.',
      projectStatus: 'Implemented.',
      callToAction: 'What do you think?',
      hashtags: ['#TypeScript', '#React', '#BuildInPublic'],
      fullPost:
        'I am thrilled to announce a revolutionary game-changer with Dev2LinkedIn and thousands of users running 10x faster workflows across TypeScript projects right now.\n\nWhat do you think?\n\n#TypeScript #React #BuildInPublic',
      wordCount: 30,
      qualityChecks: {
        projectAccuracy: true,
        evidenceBased: true,
        readability: true,
        professionalTone: false,
        noFabricatedClaims: false,
      },
    };
    const qualityRes = validateStructuredPostQuality(hypeDraft, sampleProject);
    expect(qualityRes.ok).toBe(false);

    const authenticFullPost = [
      'Most developers finish a weekend build and never share what they actually learned along the way.',
      '',
      'Writing release summaries after shipping code takes time—and jumping between screenshots, architecture notes, and social formatting usually kills the momentum.',
      '',
      'Dev2LinkedIn helps engineers turn local workspace milestones into clear LinkedIn posts directly inside their editor.',
      '',
      '• Scans source files locally to identify frameworks and verified capabilities.',
      '• Keeps secret scanning local so tokens and private keys never leave the machine.',
      '• Captures visual media and requires explicit approval before publishing anything.',
      '',
      'Under the hood, TypeScript handles extension orchestration while React and Tailwind power the preview dashboard.',
      '',
      'The most useful engineering lesson came from separating project context collection from final post approval so developers stay in complete control of every word.',
      '',
      'Core scanning, AI analysis, and preview drafts are implemented; live team workspaces are still on the roadmap.',
      '',
      'How do you keep track of what you shipped across side projects and production sprints?',
      '',
      '#TypeScript #React #DeveloperTools #BuildInPublic',
    ].join('\n');

    const completer = {
      id: 'mock-ai',
      complete: vi
        .fn()
        .mockResolvedValueOnce({ content: JSON.stringify(hypeDraft) })
        .mockResolvedValueOnce({
          content: JSON.stringify({
            hook: 'Most developers finish a weekend build and never share what they actually learned along the way.',
            problem: 'Writing release summaries after shipping code takes time.',
            projectIntroduction: 'Dev2LinkedIn helps engineers turn local milestones into clear LinkedIn posts.',
            keyFeatures: ['Local workspace scanning', 'Local secret detection', 'Explicit publish approval'],
            technologyStack: ['TypeScript for orchestration', 'React and Tailwind for the UI'],
            developmentJourney: 'Separated context collection from publishing approval.',
            projectStatus: 'Core features implemented locally.',
            callToAction: 'How do you keep track of what you shipped across sprints?',
            hashtags: ['#TypeScript', '#React', '#DeveloperTools', '#BuildInPublic'],
            fullPost: authenticFullPost,
            wordCount: 155,
            qualityChecks: {
              projectAccuracy: true,
              evidenceBased: true,
              readability: true,
              professionalTone: true,
              noFabricatedClaims: true,
            },
          }),
        }),
    };

    const result = await gen.generateWithAiProvider(completer, sampleProject, {
      style: 'development-journey',
      tone: 'storytelling',
      length: 'medium',
      language: 'en',
      includeHashtags: true,
      includeEmojis: false,
      technicalDetail: 'medium',
    });

    expect(completer.complete).toHaveBeenCalledTimes(2);
    expect(result.structuredPost?.qualityChecks.noFabricatedClaims).toBe(true);
    expect(result.structuredPost?.wordCount).toBeGreaterThanOrEqual(100);
    expect(inferTargetAudience(sampleProject)).toContain('frontend');
    expect(estimateComplexityRange(sampleProject).minWords).toBe(100);
  });
});
