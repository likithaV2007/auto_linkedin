import { describe, expect, it, vi } from 'vitest';
import {
  countCharacters,
  DraftManager,
  estimateComplexityRange,
  evaluatePostQualityScore,
  HashtagGenerator,
  inferTargetAudience,
  LINKEDIN_MAX_CHARS,
  MAX_HASHTAGS,
  PostGenerationService,
  PostValidator,
  resolveTargetWordRange,
  StructuredLinkedInPostSchema,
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

  it('generates distinct project-specific posts with 3 hooks, Zod validation, quality scoring, and refinement across 7 project types', async () => {
    const gen = new PostGenerationService();
    const projects: Array<{
      project: ProjectManifest;
      expectedStackTag: string;
    }> = [
      {
        project: {
          ...sampleProject,
          projectId: 'flutter-fit',
          projectName: 'FitPulseMobile',
          projectType: 'flutter',
          languages: ['Dart'],
          frameworks: ['Flutter'],
          description: 'Offline-first workout tracker built with Flutter.',
          readmeSummary: 'Tracks rep counts and recovery locally on Android and iOS.',
        },
        expectedStackTag: '#Flutter',
      },
      {
        project: {
          ...sampleProject,
          projectId: 'react-tea',
          projectName: 'LeafCartStore',
          projectType: 'react',
          languages: ['TypeScript'],
          frameworks: ['React', 'Vite'],
          description: 'Interactive tea storefront built with React.',
          readmeSummary: 'Product discovery and basket management in React.',
        },
        expectedStackTag: '#React',
      },
      {
        project: {
          ...sampleProject,
          projectId: 'next-billing',
          projectName: 'MeterFlowNext',
          projectType: 'nextjs',
          languages: ['TypeScript'],
          frameworks: ['Next.js', 'Tailwind'],
          description: 'Usage billing portal powered by Next.js App Router.',
          readmeSummary: 'Server-rendered invoice views and workspace settings.',
        },
        expectedStackTag: '#Nextjs',
      },
      {
        project: {
          ...sampleProject,
          projectId: 'fastapi-med',
          projectName: 'MedVaultAPI',
          projectType: 'fastapi',
          languages: ['Python'],
          frameworks: ['FastAPI'],
          description: 'Clinical record API using FastAPI and pydantic validation.',
          readmeSummary: 'Strict schema validation for patient scheduling routes.',
        },
        expectedStackTag: '#FastAPI',
      },
      {
        project: {
          ...sampleProject,
          projectId: 'node-relay',
          projectName: 'HookRelayNode',
          projectType: 'express',
          languages: ['TypeScript'],
          frameworks: ['Express'],
          description: 'Webhook signature verifier and delivery queue in Express.',
          readmeSummary: 'Verifies webhook payloads with HMAC SHA-256 before queuing.',
        },
        expectedStackTag: '#Express',
      },
      {
        project: {
          ...sampleProject,
          projectId: 'fs-kanban',
          projectName: 'SprintBoardFS',
          projectType: 'fullstack',
          languages: ['TypeScript'],
          frameworks: ['React', 'Express'],
          isMonorepo: true,
          description: 'Full-stack sprint planning monorepo with React and Express.',
          readmeSummary: 'Shared validation between React UI and Node API routes.',
        },
        expectedStackTag: '#React',
      },
      {
        project: {
          ...sampleProject,
          projectId: 'ai-review',
          projectName: 'CodeLensAI',
          projectType: 'vscode-extension',
          languages: ['TypeScript'],
          frameworks: ['VS Code API', 'Zod'],
          description: 'IDE extension that validates AI code reviews with Zod schemas.',
          readmeSummary: 'Redacts credentials locally before calling AI providers.',
        },
        expectedStackTag: '#TypeScript',
      },
    ];

    const seenHooks = new Set<string>();
    for (const { project, expectedStackTag } of projects) {
      const draft = gen.generateFromProject(project, {
        style: 'technical-showcase',
        tone: 'technical',
        length: 'medium',
        language: 'en',
        includeHashtags: true,
        includeEmojis: true,
        technicalDetail: 'high',
        targetAudience: 'Developers',
      });

      expect(draft.fullText).toContain(project.projectName);
      expect(draft.hashtags).toContain(expectedStackTag);
      expect(countCharacters(draft.fullText).withinLimit).toBe(true);
      expect(draft.structuredPost?.hookAlternatives).toHaveLength(3);
      const hookTexts = new Set(draft.structuredPost?.hookAlternatives?.map((h) => h.text));
      expect(hookTexts.size).toBe(3);
      seenHooks.add(draft.hook);

      expect((draft.structuredPost?.qualityScore?.total ?? 0) >= 80).toBe(true);
      const schemaCheck = StructuredLinkedInPostSchema.safeParse(draft.structuredPost);
      expect(schemaCheck.success).toBe(true);

      const regenHook = gen.generateFromProject(project, {
        style: 'technical-showcase',
        tone: 'technical',
        length: 'medium',
        language: 'en',
        includeHashtags: true,
        includeEmojis: true,
        technicalDetail: 'high',
        mode: 'regenerate-hook',
        currentDraftText: draft.fullText,
      });
      expect(regenHook.hook).not.toBe(draft.hook);
    }

    expect(seenHooks.size).toBe(projects.length);

    expect(resolveTargetWordRange(sampleProject, { length: 'short' })).toMatchObject({
      minWords: 100,
      maxWords: 150,
    });
    expect(resolveTargetWordRange(sampleProject, { length: 'long' })).toMatchObject({
      minWords: 250,
      maxWords: 300,
    });

    const richAiPayload = {
      postType: 'Project Launch',
      targetAudience: 'Startup Founders',
      hookAlternatives: [
        { type: 'Problem Focused', text: 'Developers build great tools yet delay sharing real progress with teams.' },
        { type: 'Engineering Focused', text: 'Separating draft approval from publishing required strict SHA-256 verification.' },
        { type: 'Product Focused', text: 'Meet CodeLensAI — turning verified IDE milestones into clear engineering updates.' },
      ],
      selectedHook: 'Separating draft approval from publishing required strict SHA-256 verification.',
      problemStatement: 'Engineering achievements often stay buried in commit history instead of readable updates.',
      projectIntroduction: 'CodeLensAI analyses local workspaces safely and prepares authentic LinkedIn posts.',
      keyFeatures: [
        { feature: 'Local Secret Redaction', benefit: 'Prevents tokens or API keys from leaving your workspace.' },
        { feature: 'Structured Zod Validation', benefit: 'Ensures AI outputs contain verified facts rather than guesswork.' },
        { feature: 'Explicit Approval Hash', benefit: 'Blocks unexpected edits right before external publishing.' },
      ],
      engineeringChallenge: 'Using SHA-256 payload hashes guarantees approved post text matches what gets published.',
      technologyStack: ['TypeScript for IDE orchestration', 'React for preview UI', 'Zod for runtime validation'],
      projectStatus: 'Core workspace scanning, AI drafting, and local approval checks are implemented.',
      closingStatement: 'The goal is simple: help builders document real software progress reliably.',
      callToAction: 'How does your team document architecture decisions and milestones today?',
      hashtags: ['#TypeScript', '#DeveloperTools', '#SoftwareEngineering', '#BuildInPublic'],
      fullPost: [
        'Separating draft approval from publishing required strict SHA-256 verification.',
        '',
        'Engineering achievements often stay buried in commit history instead of readable updates.',
        '',
        'CodeLensAI analyses local workspaces safely in your editor so builders can turn real code changes into clear LinkedIn posts.',
        '',
        '• Local Secret Redaction — Prevents tokens or API keys from leaving your workspace.',
        '• Structured Zod Validation — Ensures AI outputs contain verified facts rather than guesswork.',
        '• Explicit Approval Hash — Blocks unexpected edits right before external publishing.',
        '',
        'Engineering Challenge: Using SHA-256 payload hashes guarantees the exact approved text matches what gets published.',
        '',
        'Under the hood: TypeScript for IDE orchestration, React for the preview UI, and Zod for schema checks.',
        '',
        'Core workspace scanning, AI drafting, and local approval checks are implemented and tested locally.',
        '',
        'How does your team document architecture decisions and milestones today?',
        '',
        '#TypeScript #DeveloperTools #SoftwareEngineering #BuildInPublic',
      ].join('\n'),
      wordCount: 152,
      validation: {
        projectEvidenceChecked: true,
        noFabricatedClaims: true,
        implementationStatusAccurate: true,
        professionalTone: true,
        readabilityVerified: true,
      },
    };

    const aiCompleter = {
      id: 'mock-structured-ai',
      complete: vi.fn(async () => ({ content: JSON.stringify(richAiPayload) })),
    };

    const aiDraft = await gen.generateWithAiProvider(aiCompleter, projects[6].project, {
      style: 'new-project-launch',
      tone: 'professional',
      length: 'medium',
      language: 'en',
      includeHashtags: true,
      includeEmojis: false,
      technicalDetail: 'high',
      targetAudience: 'Startup Founders',
    });

    expect(aiDraft.structuredPost?.hookAlternatives).toHaveLength(3);
    expect(aiDraft.structuredPost?.keyFeatureBenefits).toHaveLength(3);
    expect(aiDraft.structuredPost?.qualityScore?.total).toBeGreaterThanOrEqual(80);
    expect(evaluatePostQualityScore(aiDraft.structuredPost!, projects[6].project).total).toBeGreaterThanOrEqual(80);
  });

  it('includes mobile appLink cleanly before hashtags in both fallback and AI-generated posts', async () => {
    const gen = new PostGenerationService();
    const appLink = 'https://play.google.com/store/apps/details?id=com.cholacabs.app';
    const mobileProject: ProjectManifest = {
      ...sampleProject,
      projectName: 'CholaCabsApp',
      projectType: 'flutter',
      languages: ['Dart', 'Java'],
      frameworks: ['Flutter'],
      appLink,
    };

    const localDraft = gen.generateFromProject(mobileProject, {
      style: 'new-project-launch',
      tone: 'professional',
      length: 'medium',
      language: 'en',
      includeHashtags: true,
      includeEmojis: true,
      technicalDetail: 'medium',
      appLink,
    });

    expect(localDraft.fullText).toContain(`📲 App Link: ${appLink}`);
    expect(localDraft.fullText.indexOf(`📲 App Link: ${appLink}`)).toBeLessThan(
      localDraft.fullText.lastIndexOf('#'),
    );

    const aiCompleter = {
      id: 'mock-mobile-ai',
      complete: vi.fn(async () => ({
        content: JSON.stringify({
          postType: 'New Project Launch',
          targetAudience: 'Mobile Developers',
          hookAlternatives: [
            { type: 'Problem Focused', text: 'Shipping a reliable mobile app takes more than clean UI.' },
            { type: 'Engineering Focused', text: 'We rebuilt our mobile release pipeline for faster iteration.' },
            { type: 'Product Focused', text: 'Meet the mobile experience we just shipped.' },
          ],
          selectedHook: 'Shipping a reliable mobile app takes more than clean UI.',
          problemStatement: 'Users drop off quickly when mobile booking flows feel slow or unpredictable.',
          projectIntroduction: `${mobileProject.projectName} delivers a fast, structured mobile workflow.`,
          keyFeatures: [
            { feature: 'Instant trip booking', benefit: 'reduces taps from launch to confirmation.' },
            { feature: 'Live status updates', benefit: 'keeps riders informed without manual refreshes.' },
            { feature: 'Offline-resilient state', benefit: 'preserves progress on spotty mobile networks.' },
          ],
          engineeringChallenge:
            'We kept state synchronization lightweight so low-end devices stay responsive under poor connectivity.',
          technologyStack: ['TypeScript for predictable application logic'],
          projectStatus: 'The mobile build is implemented and verified locally.',
          closingStatement: 'Focused on practical speed and clarity for everyday riders.',
          callToAction: 'What mobile UX bottleneck do you tackle first in your apps?',
          hashtags: ['#MobileDev', '#SoftwareEngineering', '#BuildInPublic'],
          fullPost: [
            'Shipping a reliable mobile app takes more than clean UI.',
            '',
            'Users drop off quickly when mobile booking flows feel slow or unpredictable.',
            '',
            `${mobileProject.projectName} delivers a fast, structured mobile workflow.`,
            '',
            '- Instant trip booking: reduces taps from launch to confirmation.',
            '- Live status updates: keeps riders informed without manual refreshes.',
            '- Offline-resilient state: preserves progress on spotty mobile networks.',
            '',
            'What mobile UX bottleneck do you tackle first in your apps?',
            '',
            '#MobileDev #SoftwareEngineering #BuildInPublic',
          ].join('\n'),
          wordCount: 95,
        }),
      })),
    };

    const aiDraft = await gen.generateWithAiProvider(aiCompleter, mobileProject, {
      style: 'new-project-launch',
      tone: 'professional',
      length: 'medium',
      language: 'en',
      includeHashtags: true,
      includeEmojis: true,
      technicalDetail: 'medium',
      appLink,
    });

    expect(aiCompleter.complete).toHaveBeenCalled();
    const firstCallArg = (aiCompleter.complete as ReturnType<typeof vi.fn>).mock.calls[0][0] as {
      userPrompt: string;
    };
    expect(firstCallArg.userPrompt).toContain(appLink);
    expect(aiDraft.fullText).toContain(`📲 App Link: ${appLink}`);
    expect(aiDraft.fullText.indexOf(`📲 App Link: ${appLink}`)).toBeLessThan(
      aiDraft.fullText.lastIndexOf('#MobileDev'),
    );
  });
});
