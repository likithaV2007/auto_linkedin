import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { DEFAULT_IGNORED_DIRS, isSafePath, isSymlink } from './security';

export interface CollectedCodeExcerpt {
  filePath: string;
  excerpt: string;
  category: 'manifest' | 'entrypoint' | 'route' | 'service' | 'model' | 'ui' | 'config' | 'source';
}

export interface CollectedProjectContext {
  workspaceRoot: string;
  filesInspected: number;
  folders: string[];
  entryPoints: string[];
  routesAndPages: string[];
  modelsAndServices: string[];
  integrations: string[];
  deploymentFiles: string[];
  testFiles: string[];
  excerpts: CollectedCodeExcerpt[];
}

const SKIP_FILE_RE =
  /(?:\.env|\.pem|\.key|\.p12|\.pfx|\.sqlite|\.db|id_rsa|credentials|secrets|lock\.yaml|package-lock\.json|yarn\.lock|\.min\.js|\.map$)/i;
const SENSITIVE_LINE_RE =
  /(?:api[_-]?key|client[_-]?secret|access[_-]?token|refresh[_-]?token|password\s*[:=]|private[_-]?key|database_url|postgres:\/\/|mongodb(?:\+srv)?:\/\/|mysql:\/\/|BEGIN [A-Z ]*PRIVATE KEY|sk-[a-zA-Z0-9]{12,}|AIza[0-9A-Za-z_-]{20,}|gsk_[a-zA-Z0-9]{15,}|ghp_[a-zA-Z0-9]{20,})/i;
const SOURCE_EXTS = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.mjs',
  '.py',
  '.dart',
  '.java',
  '.kt',
  '.go',
  '.rs',
  '.php',
  '.cs',
  '.rb',
  '.vue',
  '.svelte',
  '.astro',
  '.html',
  '.json',
  '.yaml',
  '.yml',
  '.toml',
  '.md',
]);

function defaultRedactSecrets(input: string): string {
  return input
    .split(/\r?\n/)
    .map((line) => (SENSITIVE_LINE_RE.test(line) ? '[REDACTED_SENSITIVE_LINE]' : line))
    .join('\n');
}

function classifyFile(relPath: string): CollectedCodeExcerpt['category'] {
  const lower = relPath.toLowerCase();
  const base = path.basename(lower);
  if (/readme/i.test(base) || ['package.json', 'pubspec.yaml', 'pyproject.toml', 'requirements.txt', 'pom.xml', 'go.mod', 'composer.json', 'cargo.toml'].includes(base) || base.endsWith('.csproj')) {
    return 'manifest';
  }
  if (/(?:main|index|app|extension|server|program)\.(?:ts|tsx|js|jsx|py|dart|go|cs|java|kt)$/.test(base)) {
    return 'entrypoint';
  }
  if (/(?:route|router|controller|urls\.py|views\.py|page\.(?:tsx?|jsx?|svelte|astro)|app\.tsx)/.test(lower)) {
    return 'route';
  }
  if (/(?:service|usecase|handler|repository|provider|api|client)/.test(lower)) {
    return 'service';
  }
  if (/(?:model|schema|entity|migration|prisma)/.test(lower)) {
    return 'model';
  }
  if (/(?:screen|page|component|widget|layout|view)/.test(lower)) {
    return 'ui';
  }
  if (/(?:dockerfile|docker-compose|render\.yaml|vercel\.json|netlify\.toml|\.github\/workflows)/.test(lower)) {
    return 'config';
  }
  return 'source';
}

function scoreFile(relPath: string, category: CollectedCodeExcerpt['category']): number {
  const lower = relPath.toLowerCase();
  const depthPenalty = relPath.split(/[\\/]/).length * 4;
  const weights: Record<CollectedCodeExcerpt['category'], number> = {
    entrypoint: 110,
    route: 105,
    service: 95,
    model: 92,
    ui: 85,
    manifest: 80,
    config: 70,
    source: 55,
  };
  let score = weights[category] - depthPenalty;
  if (/readme\.md$/i.test(lower)) score += 20;
  if (/(?:test|spec)\./i.test(lower) || lower.startsWith('tests/')) score -= 45;
  if (/^apps\/extension\/src\/(?:extension|dashboardPanel|mediaCapture)\.ts$/.test(relPath.replace(/\\/g, '/'))) {
    score += 18;
  }
  return score;
}

/**
 * Walks a repository safely and gathers real source code excerpts + architecture signals
 * for AI project analysis and backend code screenshot capture.
 */
export async function collectProjectContext(
  workspaceRoot: string,
  options: {
    maxFiles?: number;
    maxExcerptChars?: number;
    maxTotalChars?: number;
    redact?: (text: string) => string;
  } = {},
): Promise<CollectedProjectContext> {
  const resolvedRoot = path.resolve(workspaceRoot);
  const maxFiles = options.maxFiles ?? 12;
  const maxExcerptChars = options.maxExcerptChars ?? 1600;
  const maxTotalChars = options.maxTotalChars ?? 18_000;
  const redact = options.redact ?? defaultRedactSecrets;

  const folders = new Set<string>();
  const entryPoints: string[] = [];
  const routesAndPages: string[] = [];
  const modelsAndServices: string[] = [];
  const deploymentFiles: string[] = [];
  const testFiles: string[] = [];
  const integrations = new Set<string>();

  const candidates: Array<{
    relPath: string;
    absPath: string;
    category: CollectedCodeExcerpt['category'];
    score: number;
  }> = [];

  let filesInspected = 0;

  async function walk(currentDir: string, depth: number): Promise<void> {
    if (depth > 6 || filesInspected > 450) return;
    if (!isSafePath(resolvedRoot, currentDir) || (await isSymlink(currentDir))) return;

    let entries;
    try {
      entries = await fs.readdir(currentDir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (filesInspected > 450) break;
      const fullPath = path.join(currentDir, entry.name);
      const relPath = path.relative(resolvedRoot, fullPath).replace(/\\/g, '/');

      if (entry.isDirectory()) {
        if (DEFAULT_IGNORED_DIRS.has(entry.name) || entry.name === '.git' || entry.name === 'build') {
          continue;
        }
        if (depth <= 2) folders.add(relPath);
        await walk(fullPath, depth + 1);
        continue;
      }

      if (!entry.isFile()) continue;
      if (SKIP_FILE_RE.test(entry.name) || SKIP_FILE_RE.test(relPath)) continue;

      const ext = path.extname(entry.name).toLowerCase();
      if (!SOURCE_EXTS.has(ext) && entry.name.toLowerCase() !== 'dockerfile') continue;

      filesInspected++;
      const category = classifyFile(relPath);
      if (category === 'entrypoint') entryPoints.push(relPath);
      if (category === 'route' || category === 'ui') routesAndPages.push(relPath);
      if (category === 'model' || category === 'service') modelsAndServices.push(relPath);
      if (category === 'config') deploymentFiles.push(relPath);
      if (/(?:test|spec)/i.test(relPath)) testFiles.push(relPath);

      candidates.push({
        relPath,
        absPath: fullPath,
        category,
        score: scoreFile(relPath, category),
      });
    }
  }

  await walk(resolvedRoot, 0);
  candidates.sort((a, b) => b.score - a.score);

  const excerpts: CollectedCodeExcerpt[] = [];
  let totalChars = 0;

  for (const cand of candidates) {
    if (excerpts.length >= maxFiles || totalChars >= maxTotalChars) break;
    try {
      const stat = await fs.lstat(cand.absPath);
      if (stat.isSymbolicLink() || stat.size === 0 || stat.size > 256 * 1024) continue;
      const raw = await fs.readFile(cand.absPath, 'utf8');
      const redacted = redact(raw);

      if (/(?:firebase|firestore)/i.test(raw)) integrations.add('Firebase');
      if (/supabase/i.test(raw)) integrations.add('Supabase');
      if (/prisma/i.test(raw)) integrations.add('Prisma ORM');
      if (/(?:mongoose|mongodb)/i.test(raw)) integrations.add('MongoDB');
      if (/(?:pg|postgres|sqlalchemy|psycopg)/i.test(raw)) integrations.add('PostgreSQL');
      if (/redis/i.test(raw)) integrations.add('Redis');
      if (/stripe/i.test(raw)) integrations.add('Stripe');
      if (/api\.linkedin\.com|linkedin\.com\/oauth/i.test(raw)) integrations.add('LinkedIn API');
      if (/api\.openai\.com|generativelanguage\.googleapis|groq\.com|openrouter\.ai/i.test(raw)) {
        integrations.add('AI Providers');
      }

      const sliceLimit = Math.min(maxExcerptChars, maxTotalChars - totalChars);
      const excerpt = redacted.slice(0, sliceLimit).trim();
      if (excerpt.length < 20) continue;

      excerpts.push({
        filePath: cand.relPath,
        excerpt,
        category: cand.category,
      });
      totalChars += excerpt.length;
    } catch {
      // ignore unreadable files
    }
  }

  return {
    workspaceRoot: resolvedRoot,
    filesInspected,
    folders: Array.from(folders).slice(0, 20),
    entryPoints: entryPoints.slice(0, 10),
    routesAndPages: routesAndPages.slice(0, 15),
    modelsAndServices: modelsAndServices.slice(0, 15),
    integrations: Array.from(integrations),
    deploymentFiles: deploymentFiles.slice(0, 10),
    testFiles: testFiles.slice(0, 15),
    excerpts,
  };
}
