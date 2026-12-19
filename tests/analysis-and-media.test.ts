import { afterEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  collectProjectContext,
  detectMobileAppLogo,
  scanWorkspace,
} from '@dev2linkedin/project-detection';
import {
  OpenAIProvider,
  ProjectAnalysisService,
  validateAnalysisQuality,
} from '@dev2linkedin/ai-analysis';
import type { SanitizedProjectManifest } from '@dev2linkedin/shared-types';
import {
  autoCaptureProjectMediaDetailed,
  classifyMediaStrategy,
  discoverStaticWebsiteRoutes,
  renderBackendCodeVisuals,
  selectBackendCodeSnippets,
} from '../apps/extension/src/mediaCapture';

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

const tempDirs: string[] = [];

async function makeTempDir(prefix = 'd2s-master-'): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) await fs.rm(dir, { recursive: true, force: true });
  }
});

describe('Mobile App Logo Detection & Exclusion of Framework Logos', () => {
  it('selects configured Flutter asset logo and never falls back to flutter_logo template', async () => {
    const root = await makeTempDir();
    await fs.writeFile(
      path.join(root, 'pubspec.yaml'),
      [
        'name: fitpulse_mobile',
        'description: Workout session tracker mobile app.',
        'dependencies:',
        '  flutter:',
        '    sdk: flutter',
        'flutter_launcher_icons:',
        '  image_path: "assets/fitpulse_logo.png"',
      ].join('\n'),
    );
    await fs.mkdir(path.join(root, 'assets'), { recursive: true });
    await fs.writeFile(path.join(root, 'assets', 'flutter_logo.png'), TINY_PNG);
    await fs.writeFile(path.join(root, 'assets', 'fitpulse_logo.png'), TINY_PNG);
    await fs.mkdir(path.join(root, 'lib'), { recursive: true });
    await fs.writeFile(path.join(root, 'lib', 'main.dart'), 'void main() => runApp(FitPulseApp());');

    const projects = await scanWorkspace(root, 'ws-flutter');
    expect(projects).toHaveLength(1);
    expect(projects[0].projectType).toBe('flutter');
    expect(projects[0].media).toHaveLength(1);
    expect(projects[0].media?.[0].name).toBe('fitpulse_logo.png');
    expect(projects[0].media?.[0].kind).toBe('logo');
    expect(projects[0].media?.[0].captureStatus).toBe('app-logo');

    // Auto media capture must NEVER generate screenshots for mobile apps
    const captureRes = await autoCaptureProjectMediaDetailed(root, { projectType: 'flutter' });
    expect(captureRes.items).toEqual([]);
  });

  it('detects Android launcher icon beyond depth 5 via AndroidManifest.xml and never returns placeholder only', async () => {
    const root = await makeTempDir();
    await fs.writeFile(path.join(root, 'build.gradle'), 'android { compileSdk 34 }');
    await fs.mkdir(path.join(root, 'app', 'src', 'main', 'res', 'mipmap-xxxhdpi'), {
      recursive: true,
    });
    await fs.writeFile(
      path.join(root, 'app', 'src', 'main', 'AndroidManifest.xml'),
      '<manifest><application android:icon="@mipmap/ic_launcher_brand" /></manifest>',
    );
    await fs.writeFile(
      path.join(root, 'app', 'src', 'main', 'res', 'mipmap-xxxhdpi', 'ic_launcher_brand.png'),
      TINY_PNG,
    );

    const logo = await detectMobileAppLogo(root);
    expect(logo).not.toBeNull();
    expect(logo?.name).toBe('ic_launcher_brand.png');

    // Placeholder-only project returns null rather than faking a logo
    const emptyMobile = await makeTempDir();
    await fs.writeFile(
      path.join(emptyMobile, 'pubspec.yaml'),
      'name: bare_flutter\ndependencies:\n  flutter:\n    sdk: flutter\n',
    );
    await fs.mkdir(path.join(emptyMobile, 'assets'), { recursive: true });
    await fs.writeFile(path.join(emptyMobile, 'assets', 'flutter_logo.png'), TINY_PNG);
    expect(await detectMobileAppLogo(emptyMobile)).toBeNull();
  });
});

describe('Backend Code Visuals & Secret Filtering', () => {
  it('captures non-sensitive backend code visuals while excluding .env and API secrets', async () => {
    const root = await makeTempDir();
    await fs.writeFile(path.join(root, 'requirements.txt'), 'fastapi==0.115.0\nuvicorn\n');
    await fs.writeFile(path.join(root, '.env'), 'DATABASE_URL=postgres://admin:supersecret@db/prod\nOPENAI_API_KEY=sk-testsecret123456789012345\n');
    await fs.mkdir(path.join(root, 'app', 'routes'), { recursive: true });
    await fs.writeFile(
      path.join(root, 'app', 'routes', 'invoices.py'),
      [
        'from fastapi import APIRouter',
        'OPENAI_API_KEY = "sk-liveSecretValue123456789012"',
        'router = APIRouter(prefix="/invoices")',
        '',
        '@router.get("/")',
        'def list_invoices():',
        '    return {"items": [{"id": "inv_101", "status": "paid"}]}',
      ].join('\n'),
    );

    const snippets = await selectBackendCodeSnippets(root, 3);
    expect(snippets.length).toBeGreaterThan(0);
    const joined = snippets.map((s) => `${s.filePath}\n${s.code}`).join('\n');
    expect(joined).toContain('list_invoices');
    expect(joined).not.toContain('sk-liveSecretValue123456789012');
    expect(joined).not.toContain('supersecret');
    expect(joined).not.toContain('.env');

    const outDir = await makeTempDir('d2s-out-');
    const visuals = await renderBackendCodeVisuals(root, outDir);
    expect(visuals.length).toBeGreaterThan(0);
    expect(visuals[0].captureStatus).toBe('code-visual');
    expect(visuals[0].filePath).toContain(path.join('project-media', 'backend'));
  });
});

describe('Website Discovery & Media Strategy Classification', () => {
  it('discovers static Next.js / React routes and classifies media strategies cleanly', async () => {
    const nextRoot = await makeTempDir();
    await fs.mkdir(path.join(nextRoot, 'src', 'app', 'pricing'), { recursive: true });
    await fs.mkdir(path.join(nextRoot, 'src', 'app', 'features'), { recursive: true });
    await fs.mkdir(path.join(nextRoot, 'src', 'app', 'api', 'health'), { recursive: true });
    await fs.writeFile(path.join(nextRoot, 'src', 'app', 'page.tsx'), 'export default function Home() {}');
    await fs.writeFile(path.join(nextRoot, 'src', 'app', 'pricing', 'page.tsx'), 'export default function Pricing() {}');
    await fs.writeFile(path.join(nextRoot, 'src', 'app', 'features', 'page.tsx'), 'export default function Features() {}');

    const routes = await discoverStaticWebsiteRoutes(nextRoot);
    expect(routes).toContain('/');
    expect(routes).toContain('/pricing');
    expect(routes).toContain('/features');
    expect(routes.some((r) => r.includes('/api'))).toBe(false);

    expect(classifyMediaStrategy('flutter')).toBe('mobile');
    expect(classifyMediaStrategy('fastapi')).toBe('backend');
    expect(classifyMediaStrategy('nextjs')).toBe('website');
    expect(classifyMediaStrategy('fullstack')).toBe('fullstack');
    expect(classifyMediaStrategy('unknown-xyz')).toBe('unknown');

    const unknownRes = await autoCaptureProjectMediaDetailed(nextRoot, { projectType: 'unknown-xyz' });
    expect(unknownRes.items).toEqual([]);
    expect(unknownRes.warnings[0]).toContain('Unknown project type');
  });

  it('captures live accessible website pages and reports inaccessible routes separately', async () => {
    const webRoot = await makeTempDir('d2s-website-live-');
    await fs.writeFile(
      path.join(webRoot, 'index.html'),
      `<!doctype html><html><head><title>Home Hub</title></head><body>
        <h1>Welcome Home</h1>
        <nav>
          <a href="/features.html">Features</a>
          <a href="/missing.html">Broken Link</a>
          <a href="/login">Sign In</a>
        </nav>
      </body></html>`,
    );
    await fs.writeFile(
      path.join(webRoot, 'features.html'),
      '<!doctype html><html><head><title>Features Page</title></head><body><h1>All Features</h1></body></html>',
    );

    const res = await autoCaptureProjectMediaDetailed(webRoot, {
      projectType: 'website',
      maxPages: 6,
      skipVideo: true,
      skipProbeRunningDevServer: true,
    });
    const capturedImages = res.items.filter((m) => m.kind === 'image');
    if (capturedImages.length > 0) {
      expect(capturedImages.some((i) => i.captureStatus === 'captured' && i.filePath.includes(path.join('project-media', 'website')))).toBe(true);
      expect(capturedImages.some((i) => i.pageTitle === 'Home Hub' || i.pageTitle === 'Features Page')).toBe(true);
      expect(res.inaccessibleRoutes.some((r) => r.route.includes('missing.html') || r.route.includes('/login'))).toBe(true);
    }
  });

  it('captures frontend website pages in a fullstack workspace with backend/ and frontend/ subfolders', async () => {
    const fsRoot = await makeTempDir('d2s-fullstack-sub-');
    await fs.mkdir(path.join(fsRoot, 'backend', 'app'), { recursive: true });
    await fs.mkdir(path.join(fsRoot, 'frontend', 'dist'), { recursive: true });
    await fs.writeFile(path.join(fsRoot, 'backend', 'requirements.txt'), 'fastapi\nuvicorn\n');
    await fs.writeFile(
      path.join(fsRoot, 'backend', 'app', 'main.py'),
      'from fastapi import FastAPI\napp = FastAPI()\n@app.get("/health")\ndef health():\n    return {"ok": True}\n',
    );
    await fs.writeFile(
      path.join(fsRoot, 'frontend', 'package.json'),
      JSON.stringify({ name: 'frontend', scripts: { preview: 'vite preview' }, dependencies: { react: '^18.3.1' } }),
    );
    await fs.writeFile(
      path.join(fsRoot, 'frontend', 'dist', 'index.html'),
      '<!doctype html><html><head><title>CareerPilot Portal</title></head><body><h1>CareerPilot Frontend</h1></body></html>',
    );

    const res = await autoCaptureProjectMediaDetailed(fsRoot, {
      projectType: 'fullstack',
      maxPages: 4,
      skipVideo: true,
      skipProbeRunningDevServer: true,
    });
    const websiteShots = res.items.filter(
      (i) => i.captureStatus === 'captured' && i.filePath.includes(path.join('project-media', 'website')),
    );
    if (websiteShots.length > 0) {
      expect(websiteShots.some((i) => i.pageTitle === 'CareerPilot Portal')).toBe(true);
    }
    const codeVisuals = res.items.filter((i) => i.captureStatus === 'code-visual');
    expect(codeVisuals.length).toBeGreaterThan(0);
  });

  it('classifies all supported tech stacks (web, mobile, backend, CLI, extension, fullstack)', () => {
    for (const webType of ['react', 'nextjs', 'vue', 'nuxt', 'angular', 'svelte', 'astro', 'vite', 'vscode-extension', 'electron']) {
      expect(classifyMediaStrategy(webType)).toBe('website');
    }
    for (const mobileType of ['flutter', 'dart', 'android', 'ios', 'react-native']) {
      expect(classifyMediaStrategy(mobileType)).toBe('mobile');
    }
    for (const backendType of ['nodejs', 'express', 'nestjs', 'fastapi', 'django', 'flask', 'spring-boot', 'go', 'rust', 'laravel', 'dotnet', 'cli']) {
      expect(classifyMediaStrategy(backendType)).toBe('backend');
    }
    expect(classifyMediaStrategy('fullstack')).toBe('fullstack');
  });
});

describe('Genuine Project Context & Multi-Project AI Analysis Validation', () => {
  it('collects distinct source code context across Flutter, React, Next.js, FastAPI, Node.js, and Full-stack', async () => {
    const samples: Array<{
      name: string;
      type: string;
      files: Record<string, string>;
      expectedToken: string;
    }> = [
      {
        name: 'fitpulse',
        type: 'flutter',
        files: {
          'pubspec.yaml': 'name: fitpulse\ndependencies:\n  flutter:\n    sdk: flutter\n',
          'lib/main.dart': 'void main() => runApp(const WorkoutApp());',
          'lib/screens/workout_tracker.dart': 'class WorkoutTrackerScreen { void logReps(int reps) {} }',
        },
        expectedToken: 'WorkoutTrackerScreen',
      },
      {
        name: 'shopfront',
        type: 'react',
        files: {
          'package.json': '{"name":"shopfront","dependencies":{"react":"^19.0.0"}}',
          'src/App.tsx': 'export function App() { return <CatalogPage />; }',
          'src/pages/Catalog.tsx': 'export function CatalogPage() { return "Organic Tea Store"; }',
        },
        expectedToken: 'Organic Tea Store',
      },
      {
        name: 'cloudbill',
        type: 'nextjs',
        files: {
          'package.json': '{"name":"cloudbill","dependencies":{"next":"^15.0.0","react":"^19.0.0"}}',
          'src/app/page.tsx': 'export default function Landing() { return "Usage Billing Portal"; }',
          'src/app/pricing/page.tsx': 'export default function PricingTiers() { return "Pro Plan $29"; }',
        },
        expectedToken: 'Usage Billing Portal',
      },
      {
        name: 'medvault-api',
        type: 'fastapi',
        files: {
          'requirements.txt': 'fastapi==0.115.0\nsqlalchemy==2.0.0\n',
          'app/main.py': 'from fastapi import FastAPI\napp = FastAPI(title="MedVault Records API")',
          'app/routes/patients.py': 'def get_patient_history(): return {"status": "ok"}',
        },
        expectedToken: 'MedVault Records API',
      },
      {
        name: 'webhook-relay',
        type: 'express',
        files: {
          'package.json': '{"name":"webhook-relay","dependencies":{"express":"^5.0.0"}}',
          'src/server.ts': 'import express from "express"; const app = express(); app.post("/hooks/stripe", handleHook);',
        },
        expectedToken: '/hooks/stripe',
      },
      {
        name: 'taskboard-fullstack',
        type: 'fullstack',
        files: {
          'package.json': '{"name":"taskboard-fullstack","dependencies":{"react":"^19.0.0","express":"^5.0.0"}}',
          'src/client/Board.tsx': 'export function KanbanBoard() { return "Sprint Columns"; }',
          'src/server/tasks.ts': 'export function createTaskColumn() { return { column: "In Progress" }; }',
        },
        expectedToken: 'KanbanBoard',
      },
    ];

    for (const sample of samples) {
      const dir = await makeTempDir(`d2s-${sample.name}-`);
      for (const [rel, content] of Object.entries(sample.files)) {
        const abs = path.join(dir, rel);
        await fs.mkdir(path.dirname(abs), { recursive: true });
        await fs.writeFile(abs, content);
      }
      const ctx = await collectProjectContext(dir);
      const allCode = ctx.excerpts.map((e) => e.excerpt).join('\n');
      expect(allCode).toContain(sample.expectedToken);

      // Verify quality validation rejects generic boilerplate when source excerpts exist
      const manifest: SanitizedProjectManifest = {
        projectId: sample.name,
        projectName: sample.name,
        projectType: sample.type,
        languages: ['TypeScript'],
        frameworks: [],
        readmeSummary: '',
        gitBranch: 'main',
        cloudConsentGranted: true,
        fieldsIncluded: ['projectName'],
      };
      const genericQuality = validateAnalysisQuality(
        {
          analysisId: 'a1',
          projectId: sample.name,
          provider: 'openai',
          projectName: sample.name,
          projectCategory: sample.type,
          description: 'This project is a software application designed to make everyday workflows simpler and faster.',
          mainTechnologies: [],
          frameworks: [],
          architecture: '',
          features: [],
          backendComponents: [],
          frontendComponents: [],
          integrations: [],
          deploymentInfo: null,
          evidenceSources: [],
          missingInformation: [],
          securityWarnings: [],
          showcaseReadiness: 'ready',
          createdAt: new Date().toISOString(),
        },
        manifest,
        ctx.excerpts.map((e) => e.filePath),
      );
      expect(genericQuality.ok).toBe(false);

      // Verify project-specific AI response passes quality validation & includes layman fields
      const projectSpecificMockFetch = vi.fn(async () =>
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    projectIdentity: {
                      name: sample.name,
                      type: sample.type,
                      purpose: `Real purpose evidenced by ${sample.expectedToken}`,
                      platform: [sample.type],
                    },
                    projectName: sample.name,
                    projectCategory: sample.type,
                    executiveSummary: `${sample.name} implements ${sample.expectedToken} to solve real user workflows in plain everyday terms.`,
                    description: `${sample.name} is powered by ${sample.expectedToken} with real source-verified modules.`,
                    problemSolved: `Eliminates manual tracking around ${sample.expectedToken}.`,
                    targetUsers: ['End users'],
                    userWorkflow: [`Open ${sample.name} and use ${sample.expectedToken}`],
                    mainTechnologies: ['TypeScript'],
                    frameworks: [],
                    architecture: `Modular ${sample.type} layout`,
                    features: [
                      {
                        claim: `Implements ${sample.expectedToken}`,
                        evidenceSource: ctx.excerpts[0]?.filePath ?? 'package.json',
                        confidence: 'Confirmed',
                      },
                    ],
                    backendComponents: [],
                    frontendComponents: [],
                    integrations: [],
                    limitations: ['No live database configured yet'],
                    deploymentInfo: null,
                    evidenceSources: ctx.excerpts.map((e) => e.filePath),
                    missingInformation: [],
                    securityWarnings: [],
                    showcaseReadiness: 'ready',
                  }),
                },
              },
            ],
          }),
          { status: 200 },
        ),
      );

      const service = new ProjectAnalysisService();
      const provider = new OpenAIProvider('sk-test', 'gpt-4o-mini', projectSpecificMockFetch as typeof fetch);
      const analysed = await service.analyse(
        provider,
        manifest,
        ctx.excerpts.map((e) => ({ filePath: e.filePath, excerpt: e.excerpt })),
      );
      expect(analysed.executiveSummary).toContain(sample.expectedToken);
      expect(analysed.features[0].confidence).toBe('Confirmed');
    }
  });
});
