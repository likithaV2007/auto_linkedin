import { describe, expect, it } from 'vitest';
import {
  countCharacters,
  DraftManager,
  HashtagGenerator,
  LINKEDIN_MAX_CHARS,
  MAX_HASHTAGS,
  PostGenerationService,
  PostValidator,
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
  });
});
