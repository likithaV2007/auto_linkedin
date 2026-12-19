import * as childProcess from 'node:child_process';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as http from 'node:http';
import * as os from 'node:os';
import * as path from 'node:path';
import type { ProjectMediaItem } from '@dev2linkedin/shared-types';
import { collectProjectContext } from '@dev2linkedin/project-detection';
import { RedactionEngine } from '@dev2linkedin/security-scanner';

const COMMON_DEV_PORTS = [5173, 3000, 5174, 4173, 4200, 8080, 8000, 8081, 8888, 9000, 4321, 1234];

function existsSync(p: string): boolean {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('node:fs').existsSync(p) as boolean;
  } catch {
    return false;
  }
}

function findBrowserExecutable(): string | null {
  const localAppData = process.env.LOCALAPPDATA ?? '';
  const candidates =
    process.platform === 'win32'
      ? [
          'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
          'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
          ...(localAppData ? [path.join(localAppData, 'Google', 'Chrome', 'Application', 'chrome.exe')] : []),
          'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
          'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
          'C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe',
        ]
      : process.platform === 'darwin'
        ? [
            '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
            '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
            '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
            '/Applications/Chromium.app/Contents/MacOS/Chromium',
          ]
        : [
            '/usr/bin/google-chrome',
            '/usr/bin/google-chrome-stable',
            '/usr/bin/chromium',
            '/usr/bin/chromium-browser',
            '/snap/bin/chromium',
            '/usr/bin/brave-browser',
            '/usr/bin/microsoft-edge',
          ];

  return candidates.find((p) => existsSync(p)) ?? null;
}

async function getListeningPortCwd(port: number): Promise<string | null> {
  if (process.platform === 'win32') return null;
  return new Promise<string | null>((resolve) => {
    const proc = childProcess.spawn('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t'], {
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    let pidOut = '';
    proc.stdout?.on('data', (c) => {
      pidOut += String(c);
    });
    const timer = setTimeout(() => {
      try {
        proc.kill();
      } catch {
        // ignore
      }
      resolve(null);
    }, 600);
    proc.once('exit', () => {
      clearTimeout(timer);
      const pid = pidOut.trim().split(/\s+/)[0];
      if (!pid || !/^\d+$/.test(pid)) {
        resolve(null);
        return;
      }
      const cwdProc = childProcess.spawn('lsof', ['-p', pid, '-a', '-d', 'cwd', '-Fn'], {
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      let cwdOut = '';
      cwdProc.stdout?.on('data', (c) => {
        cwdOut += String(c);
      });
      const cwdTimer = setTimeout(() => {
        try {
          cwdProc.kill();
        } catch {
          // ignore
        }
        resolve(null);
      }, 600);
      cwdProc.once('exit', () => {
        clearTimeout(cwdTimer);
        const line = cwdOut.split(/\r?\n/).find((l) => l.startsWith('n'));
        resolve(line ? line.slice(1).trim() : null);
      });
      cwdProc.once('error', () => {
        clearTimeout(cwdTimer);
        resolve(null);
      });
    });
    proc.once('error', () => {
      clearTimeout(timer);
      resolve(null);
    });
  });
}

async function readLocalIndexTitle(websiteRoot: string): Promise<string | null> {
  for (const rel of ['index.html', path.join('dist', 'index.html'), path.join('public', 'index.html')]) {
    const full = path.join(websiteRoot, rel);
    if (!existsSync(full)) continue;
    try {
      const html = await fs.readFile(full, 'utf8');
      const m = html.match(/<title[^>]*>([^<]+)<\/title>/i);
      if (m?.[1]?.trim()) return m[1].trim().toLowerCase();
    } catch {
      // ignore
    }
  }
  return null;
}

async function probeRunningDevServer(workspacePath: string, websiteRoot: string): Promise<string | null> {
  const resolvedWorkspace = path.resolve(workspacePath);
  const localTitle = await readLocalIndexTitle(websiteRoot);

  for (const host of ['127.0.0.1', 'localhost']) {
    for (const port of COMMON_DEV_PORTS) {
      const url = `http://${host}:${port}/`;
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 300);
        const res = await fetch(url, { signal: controller.signal });
        clearTimeout(timer);
        if (!res.ok) continue;

        const cwd = await getListeningPortCwd(port);
        if (cwd) {
          const resolvedCwd = path.resolve(cwd);
          const belongs =
            resolvedCwd === resolvedWorkspace ||
            resolvedCwd.startsWith(resolvedWorkspace + path.sep);
          if (!belongs) {
            continue;
          }
          return url;
        }

        if (localTitle) {
          const body = await res.text();
          const m = body.match(/<title[^>]*>([^<]+)<\/title>/i);
          const remoteTitle = m?.[1]?.trim().toLowerCase() ?? '';
          if (remoteTitle && remoteTitle !== localTitle && !remoteTitle.includes(localTitle) && !localTitle.includes(remoteTitle)) {
            continue;
          }
        }
        return url;
      } catch {
        // not running
      }
    }
  }
  return null;
}

async function collectHtmlCandidates(workspacePath: string): Promise<string[]> {
  const candidates = [
    path.join(workspacePath, 'dist', 'index.html'),
    path.join(workspacePath, 'build', 'index.html'),
    path.join(workspacePath, 'out', 'index.html'),
    path.join(workspacePath, 'index.html'),
    path.join(workspacePath, 'public', 'index.html'),
  ];

  // Also check common monorepo sub-app folders (apps/*, packages/*, web, client, frontend)
  const subRoots = ['apps', 'packages'];
  for (const subRoot of subRoots) {
    const dirPath = path.join(workspacePath, subRoot);
    try {
      const entries = await fs.readdir(dirPath, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const base = path.join(dirPath, entry.name);
        candidates.push(
          path.join(base, 'dist', 'index.html'),
          path.join(base, 'build', 'index.html'),
          path.join(base, 'out', 'index.html'),
        );
      }
    } catch {
      // ignore
    }
  }

  for (const folder of ['web', 'client', 'frontend']) {
    const base = path.join(workspacePath, folder);
    candidates.push(
      path.join(base, 'dist', 'index.html'),
      path.join(base, 'build', 'index.html'),
      path.join(base, 'out', 'index.html'),
    );
  }

  return candidates;
}

async function startStaticPreviewServer(
  workspacePath: string,
): Promise<{ url: string; close: () => void } | null> {
  const htmlCandidates = await collectHtmlCandidates(workspacePath);

  for (const htmlFile of htmlCandidates) {
    if (existsSync(htmlFile)) {
      const rootDir = path.dirname(htmlFile);
      const server = http.createServer(async (req, res) => {
        const reqPath = (req.url ?? '/').split('?')[0];
        const rel = reqPath === '/' ? 'index.html' : reqPath.replace(/^\/+/, '');
        const full = path.resolve(rootDir, rel);
        if (!full.startsWith(path.resolve(rootDir))) {
          res.writeHead(403);
          res.end();
          return;
        }
        try {
          const data = await fs.readFile(full);
          const ext = path.extname(full).toLowerCase();
          const mime =
            ext === '.html'
              ? 'text/html'
              : ext === '.js'
                ? 'application/javascript'
                : ext === '.css'
                  ? 'text/css'
                  : ext === '.svg'
                    ? 'image/svg+xml'
                    : ext === '.png'
                      ? 'image/png'
                      : 'application/octet-stream';
          res.writeHead(200, { 'Content-Type': mime });
          res.end(data);
        } catch {
          res.writeHead(404);
          res.end();
        }
      });

      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
      const addr = server.address();
      if (addr && typeof addr !== 'string') {
        return { url: `http://127.0.0.1:${addr.port}/`, close: () => server.close() };
      }
      server.close();
    }
  }

  // Extension Webview bundle preview (e.g. VS Code / Antigravity extension projects)
  const webviewDirs = [
    path.join(workspacePath, 'apps', 'extension', 'dist', 'webview'),
    path.join(workspacePath, 'apps', 'webview', 'dist'),
    path.join(workspacePath, 'webview-ui', 'dist'),
    path.join(workspacePath, 'webview', 'dist'),
    path.join(workspacePath, 'out', 'webview'),
    path.join(workspacePath, 'dist', 'webview'),
  ];

  for (const dir of webviewDirs) {
    const jsFile = path.join(dir, 'index.js');
    if (existsSync(jsFile)) {
      const cssFile = path.join(dir, 'index.css');
      const projectName = path.basename(workspacePath);
      const server = http.createServer(async (req, res) => {
        const reqPath = (req.url ?? '/').split('?')[0];
        if (reqPath === '/index.js') {
          res.writeHead(200, { 'Content-Type': 'application/javascript' });
          res.end(await fs.readFile(jsFile));
          return;
        }
        if (reqPath === '/index.css' && existsSync(cssFile)) {
          res.writeHead(200, { 'Content-Type': 'text/css' });
          res.end(await fs.readFile(cssFile));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <link rel="stylesheet" href="/index.css" />
  <title>${projectName}</title>
</head>
<body>
  <div id="root"></div>
  <script>
    window.acquireVsCodeApi = function () {
      var mockState = {
        productName: 'Dev2Share',
        extensionVersion: '0.1.0',
        extensionStatus: 'active',
        activeSection: 'project-analysis',
        workspace: { available: true, name: ${JSON.stringify(projectName)}, path: ${JSON.stringify(workspacePath)}, folderCount: 1, detectedProject: null },
        detectedProjects: [{
          projectId: 'preview-1',
          workspaceId: 'ws-1',
          projectName: ${JSON.stringify(projectName)},
          projectType: 'vscode-extension',
          languages: ['TypeScript', 'React'],
          frameworks: ['Tailwind CSS', 'VS Code Extension'],
          dependencies: ['react', 'tailwindcss', 'typescript'],
          description: 'Antigravity IDE extension preview',
          readmeSummary: 'Turns verified local project milestones into LinkedIn developer posts.',
          developedBy: 'Developer',
          brainstorm: 'Automated project analysis, multi-page media capture, and LinkedIn publishing.',
          gitBranch: 'main',
          gitRemote: null,
          projectRootReference: '.',
          detectedFiles: ['package.json'],
          confidence: 100,
          warnings: []
        }],
        selectedProjectId: 'preview-1',
        completionEvents: [],
        securityReport: null,
        sanitizedManifest: null,
        githubUploadManifest: null,
        cloudAiConsent: false,
        aiProvider: 'gemini',
        aiModel: 'gemini-2.5-flash',
        aiKeyConfigured: false,
        aiApiKey: '',
        aiAnalysis: null,
        postDrafts: [{
          draftId: 'draft-preview',
          projectId: 'preview-1',
          style: 'professional-announcement',
          hook: 'Excited to share ' + ${JSON.stringify(projectName)} + '!',
          body: 'Automated project analysis and direct LinkedIn publishing.',
          hashtags: ['#TypeScript', '#React', '#DeveloperTools'],
          githubUrl: null,
          fullText: ${JSON.stringify(`Excited to share ${projectName}!\n\nProblem Statement: Automated project analysis, multi-page screenshots, and LinkedIn publishing.\n\nBuilt with TypeScript, React, and Tailwind CSS.`)},
          characterCount: 95,
          status: 'draft',
          versions: [],
          updatedAt: new Date().toISOString()
        }],
        githubHistory: [],
        approvalRecords: [],
        publishingHistory: [],
        linkedinConnected: true,
        linkedinMemberName: 'Developer Preview',
        linkedinMemberUrn: 'urn:li:person:preview',
        projectMedia: [],
        integrations: [],
        recentActivity: [],
        pendingApprovals: [],
        stats: { analysedProjects: 1, draftPosts: 1, pendingApprovals: 0, publishedPosts: 1 },
        lastUpdated: new Date().toISOString()
      };
      return {
        postMessage: function (msg) {
          if (msg && msg.type === 'webview:ready') {
            window.postMessage({ type: 'extension:state', payload: mockState }, '*');
          } else if (msg && msg.type === 'webview:navigate' && msg.section) {
            mockState = Object.assign({}, mockState, { activeSection: msg.section });
            window.postMessage({ type: 'extension:state', payload: mockState }, '*');
          } else if (msg && msg.type === 'webview:generatePost') {
            mockState = Object.assign({}, mockState, { activeSection: 'post-studio' });
            window.postMessage({ type: 'extension:state', payload: mockState }, '*');
          } else if (msg && msg.type === 'webview:updateProjectDetails') {
            var p = Object.assign({}, mockState.detectedProjects[0], {
              developedBy: msg.developedBy || mockState.detectedProjects[0].developedBy,
              teamCrew: msg.teamCrew || mockState.detectedProjects[0].teamCrew,
              brainstorm: msg.brainstorm || mockState.detectedProjects[0].brainstorm
            });
            mockState = Object.assign({}, mockState, { detectedProjects: [p] });
            window.postMessage({ type: 'extension:state', payload: mockState }, '*');
          }
        },
        getState: function () { return {}; },
        setState: function () {}
      };
    };
  </script>
  <script src="/index.js"></script>
</body>
</html>`);
      });

      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
      const addr = server.address();
      if (addr && typeof addr !== 'string') {
        return { url: `http://127.0.0.1:${addr.port}/`, close: () => server.close() };
      }
      server.close();
    }
  }

async function findSafeCommonCodeSnippet(
  workspacePath: string,
): Promise<{ fileName: string; code: string } | null> {
  const candidates = [
    'src/index.ts',
    'src/app.ts',
    'src/server.ts',
    'index.js',
    'app.py',
    'main.py',
    'src/main.py',
    'main.go',
    'src/main.rs',
    'Program.cs',
    'package.json',
    'README.md',
  ];
  const secretRe = /(?:AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{20,}|sk-[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{20,}|PRIVATE KEY|password\s*[:=]|secret\s*[:=])/i;

  for (const rel of candidates) {
    const full = path.join(workspacePath, rel);
    if (!existsSync(full)) continue;
    try {
      const content = await fs.readFile(full, 'utf8');
      if (secretRe.test(content)) continue;
      const snippet = content.split(/\r?\n/).slice(0, 26).join('\n').trim();
      if (snippet.length > 0) {
        return { fileName: rel, code: snippet };
      }
    } catch {
      // ignore
    }
  }
  return null;
}

  // Universal fallback: safe non-sensitive code preview for backend/CLI, or showcase card
  const projectName = path.basename(workspacePath);
  let description = `Project showcase for ${projectName}`;
  let badge = 'Project';
  try {
    const pkgPath = path.join(workspacePath, 'package.json');
    if (existsSync(pkgPath)) {
      const pkg = JSON.parse(await fs.readFile(pkgPath, 'utf8')) as {
        name?: string;
        description?: string;
        bin?: unknown;
        engines?: { vscode?: string };
      };
      if (pkg.description) description = pkg.description;
      if (pkg.engines?.vscode) badge = 'IDE Extension';
      else if (pkg.bin) badge = 'CLI Tool';
    }
  } catch {
    // ignore
  }

  const codeSnippet = await findSafeCommonCodeSnippet(workspacePath);
  const esc = (s: string) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  const cardServer = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    if (codeSnippet) {
      const numberedLines = codeSnippet.code
        .split('\n')
        .map(
          (line, idx) =>
            `<div style="display:flex;gap:16px;"><span style="color:#4b5563;user-select:none;min-width:24px;text-align:right;">${idx + 1}</span><span style="color:#e5e7eb;white-space:pre;">${esc(line)}</span></div>`,
        )
        .join('');
      res.end(`<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8" /><title>${esc(projectName)}</title></head>
<body style="margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0b0d14;color:#e5e7eb;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;">
  <div style="max-width:920px;width:92%;background:#131724;border:1px solid #262c3f;border-radius:14px;overflow:hidden;box-shadow:0 24px 60px rgba(0,0,0,0.5);">
    <div style="display:flex;align-items:center;justify-content:space-between;padding:12px 18px;background:#191e2e;border-bottom:1px solid #262c3f;">
      <div style="display:flex;align-items:center;gap:8px;">
        <span style="width:10px;height:10px;border-radius:50%;background:#ef4444;display:inline-block;"></span>
        <span style="width:10px;height:10px;border-radius:50%;background:#f59e0b;display:inline-block;"></span>
        <span style="width:10px;height:10px;border-radius:50%;background:#10b981;display:inline-block;"></span>
        <span style="margin-left:8px;font-size:12px;color:#cbd5e1;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;">${esc(codeSnippet.fileName)}</span>
      </div>
      <span style="font-size:11px;color:#c4b5fd;background:rgba(139,92,246,0.18);padding:2px 10px;border-radius:999px;">${esc(projectName)}</span>
    </div>
    <div style="padding:18px 20px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12.5px;line-height:1.65;overflow:hidden;">${numberedLines}</div>
  </div>
</body>
</html>`);
      return;
    }

    res.end(`<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8" /><title>${esc(projectName)}</title></head>
<body style="margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0b0d14;color:#e5e7eb;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;">
  <div style="max-width:780px;width:90%;background:#131724;border:1px solid #262c3f;border-radius:16px;padding:36px;box-shadow:0 24px 60px rgba(0,0,0,0.45);">
    <div style="display:inline-block;padding:4px 12px;border-radius:999px;background:rgba(139,92,246,0.18);border:1px solid rgba(139,92,246,0.4);color:#c4b5fd;font-size:12px;font-weight:600;margin-bottom:16px;">${esc(badge)}</div>
    <h1 style="margin:0 0 12px;font-size:32px;font-weight:700;letter-spacing:-0.02em;">${esc(projectName)}</h1>
    <p style="margin:0;font-size:16px;line-height:1.6;color:#9ca3af;">${esc(description)}</p>
  </div>
</body>
</html>`);
  });

  await new Promise<void>((resolve) => cardServer.listen(0, '127.0.0.1', () => resolve()));
  const cardAddr = cardServer.address();
  if (cardAddr && typeof cardAddr !== 'string') {
    return { url: `http://127.0.0.1:${cardAddr.port}/`, close: () => cardServer.close() };
  }
  cardServer.close();
  return null;
}

class SimpleCdpClient {
  private ws: WebSocket;
  private nextId = 1;
  private pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();

  private constructor(ws: WebSocket) {
    this.ws = ws;
    ws.addEventListener('message', (ev) => {
      try {
        const msg = JSON.parse(String(ev.data)) as { id?: number; result?: unknown; error?: { message?: string } };
        if (typeof msg.id === 'number') {
          const entry = this.pending.get(msg.id);
          if (entry) {
            this.pending.delete(msg.id);
            if (msg.error) entry.reject(new Error(msg.error.message ?? 'CDP error'));
            else entry.resolve(msg.result);
          }
        }
      } catch {
        // ignore events
      }
    });
  }

  public static async connect(wsUrl: string): Promise<SimpleCdpClient> {
    const ws = new WebSocket(wsUrl);
    await new Promise<void>((resolve, reject) => {
      ws.addEventListener('open', () => resolve(), { once: true });
      ws.addEventListener('error', () => reject(new Error('CDP WebSocket connection failed')), { once: true });
    });
    return new SimpleCdpClient(ws);
  }

  public send<T = unknown>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  public close(): void {
    try {
      this.ws.close();
    } catch {
      // ignore
    }
  }
}

async function captureWebUrl(
  url: string,
  outDir: string,
  onProgress?: (percent: number, stageText: string) => void,
  options: {
    staticRoutes?: string[];
    maxPages?: number;
    skipVideo?: boolean;
  } = {},
): Promise<{
  screenshotPaths: string[];
  capturedPages: Array<{ filePath: string; pageUrl: string; pageTitle: string }>;
  inaccessibleRoutes: Array<{ route: string; reason: string }>;
  videoPath?: string;
}> {
  const browserPath = findBrowserExecutable();
  if (!browserPath || typeof WebSocket === 'undefined') {
    return { screenshotPaths: [], capturedPages: [], inaccessibleRoutes: [] };
  }

  const profileDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dev2share-cdp-'));
  const proc = childProcess.spawn(
    browserPath,
    [
      '--headless=new',
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--enable-webgl',
      '--ignore-gpu-blocklist',
      '--no-sandbox',
      '--remote-debugging-port=0',
      '--window-size=1440,900',
      `--user-data-dir=${profileDir}`,
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  );

  let cdp: SimpleCdpClient | null = null;
  const screenshotPaths: string[] = [];
  const capturedPages: Array<{ filePath: string; pageUrl: string; pageTitle: string }> = [];
  const inaccessibleRoutes: Array<{ route: string; reason: string }> = [];

  try {
    const debugPort = await new Promise<number>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Browser launch timeout')), 6000);
      let buf = '';
      proc.stderr.on('data', (chunk) => {
        buf += String(chunk);
        const match = buf.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//);
        if (match) {
          clearTimeout(timer);
          resolve(Number(match[1]));
        }
      });
      proc.once('exit', () => {
        clearTimeout(timer);
        reject(new Error('Browser exited prematurely'));
      });
    });

    const targets = (await (await fetch(`http://127.0.0.1:${debugPort}/json`)).json()) as Array<{
      type: string;
      webSocketDebuggerUrl?: string;
    }>;
    const pageTarget = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
    if (!pageTarget?.webSocketDebuggerUrl) {
      return { screenshotPaths: [], capturedPages: [], inaccessibleRoutes: [] };
    }

    cdp = await SimpleCdpClient.connect(pageTarget.webSocketDebuggerUrl);
    onProgress?.(60, 'Loading rendered application for capture...');
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Page.navigate', { url });
    await new Promise((r) => setTimeout(r, 1800));
    // Wait briefly for splash/preloaders, fonts, and entrance animations to settle
    await cdp.send('Runtime.evaluate', {
      awaitPromise: true,
      expression: `(async () => {
        try { await Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 1200))]); } catch {}
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        const deadline = Date.now() + 1800;
        while (Date.now() < deadline) {
          const textLen = (document.body?.innerText || '').trim().length;
          if (textLen > 20) break;
          await new Promise((r) => setTimeout(r, 200));
        }
      })()`,
    });

    const loadCheck = await cdp.send<{ result?: { value?: boolean } }>('Runtime.evaluate', {
      returnByValue: true,
      expression: `(() => {
        const href = window.location.href || '';
        const text = (document.body && document.body.innerText) || '';
        return href.startsWith('chrome-error://') || text.includes("This site can't be reached") || text.includes('ERR_CONNECTION_REFUSED');
      })()`,
    });
    if (loadCheck.result?.value) {
      inaccessibleRoutes.push({ route: url, reason: 'Failed to connect or render initial URL' });
      return { screenshotPaths: [], capturedPages: [], inaccessibleRoutes };
    }

    onProgress?.(68, 'Discovering accessible pages and routes...');

    const MAX_SCREENSHOTS = options.maxPages ?? 10;
    const videoFrames: string[] = [];
    const usedNames = new Set<string>();
    const makeSafeName = (raw: string, fallback: string): string => {
      const cleaned = raw.replace(/[<>:"/\\|?*]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 32) || fallback;
      let name = `${cleaned}.png`;
      let n = 2;
      while (usedNames.has(name.toLowerCase())) {
        name = `${cleaned} (${n}).png`;
        n++;
      }
      usedNames.add(name.toLowerCase());
      return name;
    };

    const normalizeUrlKey = (rawUrl: string): string => {
      try {
        const parsed = new URL(rawUrl);
        return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '') || '/'}${parsed.search}`;
      } catch {
        return rawUrl.replace(/\/+$/, '');
      }
    };
    const hashBase64 = (b64: string): string =>
      crypto.createHash('sha1').update(b64).digest('hex');

    // Capture initial landing/welcome screen first
    const heroShot = await cdp.send<{ data: string }>('Page.captureScreenshot', {
      format: 'png',
      captureBeyondViewport: false,
    });
    const initialTitleRes = await cdp.send<{ result?: { value?: string } }>('Runtime.evaluate', {
      returnByValue: true,
      expression: `document.title || 'Home Page'`,
    });
    const initialTitle = initialTitleRes.result?.value || 'Home Page';
    const heroPath = path.join(outDir, makeSafeName('Home Page', 'Home Page'));
    await fs.writeFile(heroPath, Buffer.from(heroShot.data, 'base64'));
    screenshotPaths.push(heroPath);
    capturedPages.push({ filePath: heroPath, pageUrl: url, pageTitle: initialTitle });
    videoFrames.push(heroShot.data);

    const seenFinalUrls = new Set<string>([normalizeUrlKey(url)]);
    const seenShotHashes = new Set<string>([hashBase64(heroShot.data)]);

    // If the site has an intro gate button ("Start the Journey", "Enter", "Explore", etc.), click it to unlock the rest of the site
    const introClicked = await cdp.send<{ result?: { value?: boolean } }>('Runtime.evaluate', {
      returnByValue: true,
      expression: `(() => {
        const ctaRe = /^(?:start(?:\\s+the)?\\s+journey|enter(?:\\s+site)?|explore|get\\s+started|begin|continue|launch|skip\\s+intro)$/i;
        const els = Array.from(document.querySelectorAll('button, a, [role="button"]'));
        for (const el of els) {
          const text = (el.textContent || '').replace(/\\s+/g, ' ').trim();
          if (!ctaRe.test(text)) continue;
          const rect = el.getBoundingClientRect();
          if (rect.width > 0 && rect.height > 0) {
            el.click();
            return true;
          }
        }
        return false;
      })()`,
    });
    if (introClicked.result?.value) {
      await new Promise((r) => setTimeout(r, 1400));
      const postIntroShot = await cdp.send<{ data: string }>('Page.captureScreenshot', {
        format: 'png',
        captureBeyondViewport: false,
      });
      const postHash = hashBase64(postIntroShot.data);
      if (!seenShotHashes.has(postHash)) {
        seenShotHashes.add(postHash);
        const mainPath = path.join(outDir, makeSafeName('Main View', 'Main View'));
        await fs.writeFile(mainPath, Buffer.from(postIntroShot.data, 'base64'));
        screenshotPaths.push(mainPath);
        capturedPages.push({ filePath: mainPath, pageUrl: url, pageTitle: `${initialTitle} — Main` });
        videoFrames.push(postIntroShot.data);
      }
    }

    const AUTH_OR_RESTRICTED_RE = /\/(?:login|signin|sign-in|signup|register|admin|oauth|callback|logout|reset-password)\b/i;

    // 1. Discover initial page title/tab name, same-origin routes, and SPA nav/tab buttons
    const discovered = await cdp.send<{
      result?: {
        value?: {
          firstTabLabel: string;
          pageTitle: string;
          links: Array<{ url: string; label: string }>;
          tabCount: number;
        };
      };
    }>('Runtime.evaluate', {
      returnByValue: true,
      expression: `(() => {
        const origin = window.location.origin;
        const currentPath = window.location.pathname;
        const seen = new Set([currentPath]);
        const links = [];
        for (const a of Array.from(document.querySelectorAll('a[href]'))) {
          try {
            const u = new URL(a.href, origin);
            if (u.origin !== origin) continue;
            if (seen.has(u.pathname)) continue;
            if (/\\.(png|jpg|jpeg|gif|svg|pdf|zip|css|js)$/i.test(u.pathname)) continue;
            seen.add(u.pathname);
            const rawText = (a.textContent || '').trim();
            const pathLabel = u.pathname.replace(/^\\/+|\\/+$/g, '').replace(/[-_]+/g, ' ');
            const label = rawText || pathLabel || 'Page';
            links.push({ url: u.toString(), label });
          } catch {}
        }
        const tabButtons = Array.from(document.querySelectorAll('nav button, aside nav button, [role="tab"]'));
        const firstTabLabel = (tabButtons[0]?.textContent || '').trim() || document.title || 'Home Page';
        return { firstTabLabel, pageTitle: document.title || firstTabLabel, links, tabCount: tabButtons.length };
      })()`,
    });

    const firstLabel = discovered.result?.value?.firstTabLabel || 'Home Page';
    const firstTitle = discovered.result?.value?.pageTitle || firstLabel;
    const domLinks = discovered.result?.value?.links ?? [];
    const tabCount = discovered.result?.value?.tabCount ?? 0;

    // Merge static route discoveries with DOM links cleanly without duplicates
    const baseOrigin = new URL(url).origin;
    const seenPathnames = new Set<string>([new URL(url).pathname]);
    const routeLinks: Array<{ url: string; label: string }> = [];

    for (const link of domLinks) {
      try {
        const parsed = new URL(link.url);
        if (AUTH_OR_RESTRICTED_RE.test(parsed.pathname)) {
          inaccessibleRoutes.push({ route: parsed.pathname, reason: 'Skipped restricted/auth route' });
          continue;
        }
        if (!seenPathnames.has(parsed.pathname)) {
          seenPathnames.add(parsed.pathname);
          routeLinks.push(link);
        }
      } catch {
        // ignore invalid link
      }
    }

    for (const staticRoute of options.staticRoutes ?? []) {
      const normalizedPath = staticRoute.startsWith('/') ? staticRoute : `/${staticRoute}`;
      if (seenPathnames.has(normalizedPath)) continue;
      if (AUTH_OR_RESTRICTED_RE.test(normalizedPath)) {
        inaccessibleRoutes.push({ route: normalizedPath, reason: 'Skipped restricted/auth route' });
        continue;
      }
      seenPathnames.add(normalizedPath);
      const label = normalizedPath.replace(/^\/+|\/+$/g, '').replace(/[/_-]+/g, ' ') || 'Home Page';
      routeLinks.push({ url: `${baseOrigin}${normalizedPath}`, label });
    }

    // 2. Capture route pages (landing/welcome page already captured above)

    if (routeLinks.length > 0) {
      for (let i = 0; i < routeLinks.length && screenshotPaths.length < MAX_SCREENSHOTS; i++) {
        const route = routeLinks[i];
        try {
          const checkRes = await fetch(route.url, { redirect: 'manual', signal: AbortSignal.timeout(4000) });
          if (checkRes.status >= 400 || checkRes.status === 401 || checkRes.status === 403) {
            inaccessibleRoutes.push({ route: route.url, reason: `HTTP ${checkRes.status}` });
            continue;
          }
          if (checkRes.status >= 300 && checkRes.status < 400) {
            const loc = checkRes.headers.get('location') ?? '';
            if (AUTH_OR_RESTRICTED_RE.test(loc)) {
              inaccessibleRoutes.push({ route: route.url, reason: 'Redirects to authentication page' });
              continue;
            }
          }
        } catch (err) {
          inaccessibleRoutes.push({
            route: route.url,
            reason: err instanceof Error ? err.message : 'Request failed',
          });
          continue;
        }

        await cdp.send('Page.navigate', { url: route.url });
        await new Promise((r) => setTimeout(r, 1100));
        const routeStatus = await cdp.send<{
          result?: { value?: { blocked: boolean; title: string; finalUrl: string } };
        }>('Runtime.evaluate', {
          returnByValue: true,
          expression: `(() => {
            const href = window.location.href || '';
            const txt = (document.body?.innerText || '').trim();
            const is404 = /\\b(?:404|page not found|cannot get|unauthorized|access denied)\\b/i.test(document.title + ' ' + txt.slice(0, 300));
            return {
              blocked: href.startsWith('chrome-error://') || is404,
              title: document.title || '${route.label.replace(/'/g, '')}',
              finalUrl: href
            };
          })()`,
        });
        if (routeStatus.result?.value?.blocked) {
          inaccessibleRoutes.push({ route: route.url, reason: 'Route returned 404/error or blocked state' });
          continue;
        }
        const finalUrl = routeStatus.result?.value?.finalUrl || route.url;
        const finalUrlKey = normalizeUrlKey(finalUrl);
        if (seenFinalUrls.has(finalUrlKey)) {
          inaccessibleRoutes.push({ route: route.url, reason: `Redirected to already-captured page (${finalUrl})` });
          continue;
        }
        const shot = await cdp.send<{ data: string }>('Page.captureScreenshot', {
          format: 'png',
          captureBeyondViewport: false,
        });
        const shotHash = hashBase64(shot.data);
        if (seenShotHashes.has(shotHash)) {
          continue;
        }
        seenFinalUrls.add(finalUrlKey);
        seenShotHashes.add(shotHash);
        const shotPath = path.join(outDir, makeSafeName(route.label, `Page ${screenshotPaths.length + 1}`));
        await fs.writeFile(shotPath, Buffer.from(shot.data, 'base64'));
        screenshotPaths.push(shotPath);
        capturedPages.push({
          filePath: shotPath,
          pageUrl: finalUrl,
          pageTitle: routeStatus.result?.value?.title || route.label,
        });
        videoFrames.push(shot.data);
        onProgress?.(Math.min(78, 70 + i * 2), `Captured ${path.basename(shotPath)}...`);
      }
    } else if (tabCount > 1) {
      for (let i = 1; i < tabCount && screenshotPaths.length < MAX_SCREENSHOTS; i++) {
        const labelRes = await cdp.send<{ result?: { value?: string } }>('Runtime.evaluate', {
          returnByValue: true,
          expression: `(() => {
            const btns = Array.from(document.querySelectorAll('nav button, aside nav button, [role="tab"]'));
            const b = btns[${i}];
            if (!b) return '';
            b.click();
            return (b.textContent || '').trim();
          })()`,
        });
        await new Promise((r) => setTimeout(r, 700));
        const shot = await cdp.send<{ data: string }>('Page.captureScreenshot', { format: 'png' });
        const shotHash = hashBase64(shot.data);
        if (seenShotHashes.has(shotHash)) {
          continue;
        }
        seenShotHashes.add(shotHash);
        const label = labelRes.result?.value || `View ${i + 1}`;
        const shotPath = path.join(outDir, makeSafeName(label, `View ${i + 1}`));
        await fs.writeFile(shotPath, Buffer.from(shot.data, 'base64'));
        screenshotPaths.push(shotPath);
        capturedPages.push({ filePath: shotPath, pageUrl: url, pageTitle: label });
        videoFrames.push(shot.data);
        onProgress?.(Math.min(78, 70 + i * 3), `Captured ${path.basename(shotPath)}...`);
      }
    }

    // If still only welcome/main view (single-page / portfolio site), capture distinct sections + mobile view
    if (screenshotPaths.length <= 2) {
      const sectionMeta = await cdp.send<{
        result?: { value?: Array<{ label: string; top: number }> };
      }>('Runtime.evaluate', {
        returnByValue: true,
        expression: `(() => {
          const totalH = Math.max(document.body.scrollHeight, document.documentElement.scrollHeight);
          const sections = Array.from(document.querySelectorAll('main > section, section[id], [data-section]'));
          const targets = [];
          for (let i = 0; i < sections.length && targets.length < 5; i++) {
            const el = sections[i];
            const rect = el.getBoundingClientRect();
            const absTop = Math.round(rect.top + window.scrollY);
            if (absTop < 250) continue;
            const rawId = el.getAttribute('id') || el.getAttribute('aria-label') || el.querySelector('h1,h2,h3')?.textContent || ('Section ' + (i + 1));
            const label = String(rawId).replace(/[-_]+/g, ' ').trim().slice(0, 28) || ('Section ' + (i + 1));
            targets.push({ label, top: absTop });
          }
          if (targets.length === 0 && totalH > 1100) {
            for (const frac of [0.25, 0.5, 0.75]) {
              targets.push({ label: 'Section ' + Math.round(frac * 100) + '%', top: Math.round(totalH * frac) });
            }
          }
          return targets;
        })()`,
      });

      const targets = sectionMeta.result?.value ?? [];
      for (let sIdx = 0; sIdx < targets.length && screenshotPaths.length < MAX_SCREENSHOTS; sIdx++) {
        const target = targets[sIdx];
        await cdp.send('Runtime.evaluate', {
          expression: `(() => {
            window.scrollTo({ top: ${target.top}, behavior: 'instant' });
            window.dispatchEvent(new Event('scroll'));
          })()`,
        });
        await new Promise((r) => setTimeout(r, 750));
        const scrollShot = await cdp.send<{ data: string }>('Page.captureScreenshot', {
          format: 'png',
          captureBeyondViewport: false,
        });
        const shotHash = hashBase64(scrollShot.data);
        if (seenShotHashes.has(shotHash)) continue;
        seenShotHashes.add(shotHash);
        const scrollPath = path.join(outDir, makeSafeName(target.label, `Section ${sIdx + 1}`));
        await fs.writeFile(scrollPath, Buffer.from(scrollShot.data, 'base64'));
        screenshotPaths.push(scrollPath);
        capturedPages.push({
          filePath: scrollPath,
          pageUrl: `${url}#${target.label.toLowerCase().replace(/\s+/g, '-')}`,
          pageTitle: `${firstTitle} — ${target.label}`,
        });
        videoFrames.push(scrollShot.data);
      }

      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width: 390,
        height: 844,
        deviceScaleFactor: 2,
        mobile: true,
      });
      await cdp.send('Runtime.evaluate', { expression: `window.scrollTo(0, 0);` });
      await new Promise((r) => setTimeout(r, 450));
      const mobileShot = await cdp.send<{ data: string }>('Page.captureScreenshot', { format: 'png' });
      const mobilePath = path.join(outDir, makeSafeName('Mobile View', 'Mobile View'));
      await fs.writeFile(mobilePath, Buffer.from(mobileShot.data, 'base64'));
      screenshotPaths.push(mobilePath);
      capturedPages.push({ filePath: mobilePath, pageUrl: url, pageTitle: `${firstTitle} (Mobile)` });
      await cdp.send('Emulation.clearDeviceMetricsOverride');
    }

    if (options.skipVideo) {
      return { screenshotPaths, capturedPages, inaccessibleRoutes };
    }

    // Record full-process interactive walkthrough (~24s: 48 frames x 500ms)
    onProgress?.(82, 'Recording full-process action walkthrough video...');
    await cdp.send('Page.navigate', { url });
    await new Promise((r) => setTimeout(r, 900));

    type CaptionedFrame = { data: string; caption: string; isPng?: boolean };
    const interactiveFrames: CaptionedFrame[] = [];
    const captureFrame = async (caption: string, repeat = 2) => {
      const f = await cdp!.send<{ data: string }>('Page.captureScreenshot', { format: 'jpeg', quality: 80 });
      for (let r = 0; r < repeat; r++) {
        interactiveFrames.push({ data: f.data, caption });
      }
    };

    const runSafeUiAction = async (script: string): Promise<string> => {
      try {
        const res = await cdp!.send<{ result?: { value?: string } }>('Runtime.evaluate', {
          returnByValue: true,
          expression: script,
        });
        return res.result?.value ?? '';
      } catch {
        return '';
      }
    };

    if (tabCount > 1) {
      // Extension / Tabbed SPA workflow: perform every real user action end-to-end
      await captureFrame('1/6 Project Analysis: Inspecting detected project, tech stack & security', 3);

      // Action: Click Analyse Project if visible (without triggering destructive actions)
      const analyseClicked = await runSafeUiAction(`(() => {
        const btn = Array.from(document.querySelectorAll('button')).find(b => !b.disabled && /analyse|analyze|scan/i.test(b.textContent || ''));
        if (btn) { btn.scrollIntoView({ block: 'center' }); btn.click(); return 'clicked'; }
        return '';
      })()`);
      if (analyseClicked) {
        await new Promise((r) => setTimeout(r, 350));
        await captureFrame('1/6 Action: Running Project Analysis & local security check', 3);
      }

      // Action: Click Edit and interact with form inputs if available
      const editClicked = await runSafeUiAction(`(() => {
        const editBtn = Array.from(document.querySelectorAll('button')).find(b => !b.disabled && /^\\s*edit\\b/i.test(b.textContent || ''));
        if (editBtn) { editBtn.scrollIntoView({ block: 'center' }); editBtn.click(); return 'clicked'; }
        return '';
      })()`);
      if (editClicked) {
        await new Promise((r) => setTimeout(r, 300));
        await captureFrame('2/6 Action: Editing project summary & team details', 3);
      }

      // Action: Toggle a media item in Media Gallery
      const mediaToggled = await runSafeUiAction(`(() => {
        const mediaBtn = Array.from(document.querySelectorAll('button')).find(b => !b.disabled && /select|deselect|photo|screenshot|video/i.test((b.getAttribute('aria-label') || '') + ' ' + (b.textContent || '')));
        if (mediaBtn) { mediaBtn.scrollIntoView({ block: 'center' }); mediaBtn.click(); return (mediaBtn.textContent || 'media').trim(); }
        return '';
      })()`);
      if (mediaToggled) {
        await new Promise((r) => setTimeout(r, 300));
        await captureFrame('2/6 Action: Selecting photos or demo video in Media Gallery', 3);
      }

      // Action: Click Generate LinkedIn Post
      await runSafeUiAction(`(() => {
        const genBtn = Array.from(document.querySelectorAll('button')).find(b => !b.disabled && /generate linkedin post/i.test(b.textContent || ''));
        if (genBtn) { genBtn.scrollIntoView({ block: 'center' }); genBtn.click(); }
      })()`);
      await new Promise((r) => setTimeout(r, 500));
      await captureFrame('3/6 Action: Generating plain-language LinkedIn post', 4);

      // Action: Switch Post Style / Tone dropdown to demonstrate dynamic style options
      const styleChanged = await runSafeUiAction(`(() => {
        const sel = document.querySelector('select');
        if (sel && sel.options.length > 1) {
          sel.scrollIntoView({ block: 'center' });
          sel.selectedIndex = (sel.selectedIndex + 1) % sel.options.length;
          sel.dispatchEvent(new Event('change', { bubbles: true }));
          return sel.options[sel.selectedIndex]?.text || 'style';
        }
        return '';
      })()`);
      if (styleChanged) {
        await new Promise((r) => setTimeout(r, 350));
        await captureFrame(`3/6 Action: Switching post style (${styleChanged})`, 3);
      }

      // Action: Click Edit Preview on Preview & Publish to show live editing
      const previewEdited = await runSafeUiAction(`(() => {
        const epBtn = Array.from(document.querySelectorAll('button')).find(b => !b.disabled && /edit preview/i.test(b.textContent || ''));
        if (epBtn) { epBtn.scrollIntoView({ block: 'center' }); epBtn.click(); return 'clicked'; }
        return '';
      })()`);
      if (previewEdited) {
        await new Promise((r) => setTimeout(r, 350));
        await captureFrame('4/6 Action: Editing live post preview before approval', 3);
      }

      // Focus on Approve & Publish button (without actually clicking publish)
      await runSafeUiAction(`(() => {
        const pubBtn = Array.from(document.querySelectorAll('button')).find(b => /approve & publish/i.test(b.textContent || ''));
        if (pubBtn) pubBtn.scrollIntoView({ block: 'center' });
      })()`);
      await new Promise((r) => setTimeout(r, 300));
      await captureFrame('5/6 Approval Gate: User reviews & approves before anything posts', 3);

      // Visit remaining navigation tabs and interact with safe controls inside them
      for (let t = 2; t < Math.min(tabCount, 6); t++) {
        const label = await runSafeUiAction(`(() => {
          const btns = Array.from(document.querySelectorAll('nav button, aside nav button, [role="tab"]'));
          const b = btns[${t}];
          if (!b) return '';
          b.click();
          window.scrollTo(0, 0);
          return (b.textContent || '').trim();
        })()`);
        await new Promise((r) => setTimeout(r, 400));
        if (label) {
          await captureFrame(`6/6 ${label}: Managing account connection & publishing history`, 3);
        }
      }
    } else {
      // Website / Web App: perform real interactive actions (tabs, buttons, filters, dropdowns, inputs, accordions, pages)
      await captureFrame('1/5 Website Home: Initial view & primary actions', 3);

      // Discover and execute safe interactive controls on the page
      const actionCountRaw = await runSafeUiAction(`(() => {
        window.__dev2shareActions = Array.from(document.querySelectorAll(
          '[role="tab"], nav button, button:not([disabled]), summary, [role="switch"], select, input[type="search"], input[type="text"]'
        )).filter(el => {
          const rect = el.getBoundingClientRect();
          if (rect.width === 0 || rect.height === 0) return false;
          const txt = ((el.textContent || '') + ' ' + (el.getAttribute('aria-label') || '')).trim();
          return !/delete|remove|logout|sign out|disconnect|publish|pay|checkout|reset/i.test(txt);
        }).slice(0, 10);
        return String(window.__dev2shareActions.length);
      })()`);
      const actionCount = Number(actionCountRaw || '0');

      for (let idx = 0; idx < actionCount; idx++) {
        const actionDesc = await runSafeUiAction(`(() => {
          const el = (window.__dev2shareActions || [])[${idx}];
          if (!el) return '';
          el.scrollIntoView({ block: 'center', behavior: 'instant' });
          const tag = el.tagName.toLowerCase();
          const label = ((el.textContent || '') || el.getAttribute('aria-label') || el.getAttribute('placeholder') || tag).replace(/\\s+/g, ' ').trim().slice(0, 42);
          if (tag === 'select' && el.options && el.options.length > 1) {
            el.selectedIndex = (el.selectedIndex + 1) % el.options.length;
            el.dispatchEvent(new Event('change', { bubbles: true }));
            return 'Changed option: ' + (el.options[el.selectedIndex]?.text || label);
          }
          if (tag === 'input') {
            const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
            if (setter) setter.call(el, el.value || 'Demo');
            else el.value = el.value || 'Demo';
            el.dispatchEvent(new Event('input', { bubbles: true }));
            el.dispatchEvent(new Event('change', { bubbles: true }));
            return 'Entered input: ' + label;
          }
          el.click();
          return 'Clicked: ' + (label || 'Control');
        })()`);
        if (actionDesc) {
          await new Promise((r) => setTimeout(r, 400));
          await captureFrame(`Action ${idx + 1}: ${actionDesc}`, 3);

          // If a modal/dialog opened, close it cleanly after capturing
          await runSafeUiAction(`(() => {
            const dlg = document.querySelector('[role="dialog"], dialog[open], .modal');
            if (!dlg) return;
            const closeBtn = Array.from(dlg.querySelectorAll('button')).find(b => /close|cancel|ok|×/i.test((b.textContent || '') + ' ' + (b.getAttribute('aria-label') || '')));
            if (closeBtn) closeBtn.click();
          })()`);
        }
      }

      // Also include captured sub-pages / routes & mobile responsive view
      for (let idx = 0; idx < videoFrames.length; idx++) {
        const cap =
          idx === videoFrames.length - 1 && screenshotPaths.some((p) => p.includes('Mobile'))
            ? 'Responsive View: Mobile layout verification'
            : `Page Action (${idx + 1}/${videoFrames.length}): Navigating site routes`;
        for (let r = 0; r < 3; r++) {
          interactiveFrames.push({ data: videoFrames[idx], caption: cap, isPng: true });
        }
      }
    }

    // Pad up to 48 frames (24 seconds at 500ms/frame) if needed, or cap at 52 frames (26s)
    const fallbackPool: CaptionedFrame[] = [
      ...interactiveFrames,
      ...videoFrames.map((data, i) => ({
        data,
        caption: `Feature View ${i + 1}: Interactive state & workflow overview`,
        isPng: true,
      })),
    ];
    let padIdx = 0;
    while (fallbackPool.length < 48 && interactiveFrames.length > 0) {
      fallbackPool.push(interactiveFrames[padIdx % interactiveFrames.length]);
      padIdx++;
    }
    while (fallbackPool.length < 48) {
      const frame = await cdp.send<{ data: string }>('Page.captureScreenshot', { format: 'jpeg', quality: 78 });
      fallbackPool.push({
        data: frame.data,
        caption: 'Complete Walkthrough: Interactive workflow verification',
      });
    }
    const finalFrames = fallbackPool.slice(0, 52);

    const webmEval = await cdp.send<{ result?: { value?: string } }>('Runtime.evaluate', {
      awaitPromise: true,
      returnByValue: true,
      expression: `(async () => {
        const frames = ${JSON.stringify(finalFrames)};
        const canvas = document.createElement('canvas');
        canvas.width = 1280;
        canvas.height = 720;
        const ctx = canvas.getContext('2d');
        if (!ctx || typeof MediaRecorder === 'undefined') return '';
        const stream = canvas.captureStream(10);
        const chunks = [];
        const recorder = new MediaRecorder(stream, { mimeType: 'video/webm' });
        recorder.ondataavailable = (e) => { if (e.data && e.data.size > 0) chunks.push(e.data); };
        const done = new Promise((res) => { recorder.onstop = res; });
        recorder.start();
        for (let i = 0; i < frames.length; i++) {
          const item = frames[i];
          const img = new Image();
          const prefix = item.isPng ? 'data:image/png;base64,' : 'data:image/jpeg;base64,';
          await new Promise((r) => { img.onload = r; img.src = prefix + item.data; });
          ctx.drawImage(img, 0, 0, 1280, 720);
          if (item.caption) {
            ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
            ctx.fillRect(32, 652, 1216, 48);
            ctx.strokeStyle = 'rgba(99, 102, 241, 0.65)';
            ctx.lineWidth = 1.5;
            ctx.strokeRect(32, 652, 1216, 48);
            ctx.fillStyle = '#F8FAFC';
            ctx.font = '600 18px Inter, Segoe UI, system-ui, sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(item.caption, 640, 676, 1180);
          }
          await new Promise((r) => setTimeout(r, 500));
        }
        recorder.stop();
        await done;
        const blob = new Blob(chunks, { type: 'video/webm' });
        const reader = new FileReader();
        return await new Promise((res) => {
          reader.onloadend = () => res(String(reader.result || '').split(',')[1] || '');
          reader.readAsDataURL(blob);
        });
      })()`,
    });

    let videoPath: string | undefined;
    const b64Video = webmEval.result?.value;
    if (b64Video && b64Video.length > 64) {
      videoPath = path.join(outDir, 'Working Demo (Full Walkthrough).webm');
      await fs.writeFile(videoPath, Buffer.from(b64Video, 'base64'));
      onProgress?.(92, 'Finalizing Media Gallery assets...');
    }

    return { screenshotPaths, capturedPages, inaccessibleRoutes, videoPath };
  } catch {
    return { screenshotPaths, capturedPages, inaccessibleRoutes };
  } finally {
    cdp?.close();
    try {
      proc.kill();
    } catch {
      // ignore
    }
    await fs.rm(profileDir, { recursive: true, force: true }).catch(() => {});
  }
}

export type MediaStrategyKind = 'mobile' | 'backend' | 'website' | 'fullstack' | 'unknown';

export function classifyMediaStrategy(projectType?: string): MediaStrategyKind {
  const t = (projectType ?? '').toLowerCase();
  if (['flutter', 'dart', 'mobile-app', 'android', 'ios', 'react-native'].includes(t)) {
    return 'mobile';
  }
  if (t === 'fullstack') {
    return 'fullstack';
  }
  if (
    [
      'website',
      'react',
      'nextjs',
      'vue',
      'nuxt',
      'angular',
      'svelte',
      'sveltekit',
      'remix',
      'gatsby',
      'astro',
      'vite',
      'html',
      'static-web',
      'vscode-extension',
      'electron',
      'tauri',
    ].includes(t)
  ) {
    return 'website';
  }
  if (
    [
      'nodejs',
      'express',
      'nestjs',
      'python',
      'fastapi',
      'django',
      'flask',
      'java',
      'spring-boot',
      'php',
      'laravel',
      'go',
      'csharp',
      'dotnet',
      'rust',
      'ruby',
      'rails',
      'kotlin',
      'swift',
      'cli',
      'library',
      'c',
      'cpp',
    ].includes(t)
  ) {
    return 'backend';
  }
  return 'unknown';
}

export async function discoverStaticWebsiteRoutes(workspacePath: string): Promise<string[]> {
  const resolvedRoot = path.resolve(workspacePath);
  const routes = new Set<string>(['/']);

  async function walkRoutes(dir: string, baseRoute: string, mode: 'next-app' | 'pages', depth: number): Promise<void> {
    if (depth > 4 || routes.size >= 25) return;
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (entry.name.startsWith('_') || entry.name === 'api' || entry.name.startsWith('[')) continue;
        const segment = entry.name.startsWith('(') && entry.name.endsWith(')') ? '' : `/${entry.name}`;
        await walkRoutes(path.join(dir, entry.name), `${baseRoute}${segment}`, mode, depth + 1);
      } else if (entry.isFile()) {
        const ext = path.extname(entry.name);
        if (!['.tsx', '.jsx', '.ts', '.js', '.astro', '.svelte', '.vue'].includes(ext)) continue;
        const name = path.basename(entry.name, ext);
        if (mode === 'next-app') {
          if (name === 'page') {
            routes.add(baseRoute || '/');
          }
        } else {
          if (name.startsWith('_') || name.startsWith('[') || name === '404' || name === '500') continue;
          const r = name === 'index' ? baseRoute || '/' : `${baseRoute}/${name}`;
          routes.add(r.replace(/\/+/g, '/'));
        }
      }
    }
  }

  for (const appDir of ['app', 'src/app']) {
    await walkRoutes(path.join(resolvedRoot, appDir), '', 'next-app', 0);
  }
  for (const pagesDir of ['pages', 'src/pages']) {
    await walkRoutes(path.join(resolvedRoot, pagesDir), '', 'pages', 0);
  }

  // Check router definitions in src/App.* or src/routes* or sitemap.xml
  for (const rel of ['src/App.tsx', 'src/App.jsx', 'src/routes.ts', 'src/router.ts', 'src/router/index.ts']) {
    try {
      const content = await fs.readFile(path.join(resolvedRoot, rel), 'utf8');
      for (const m of content.matchAll(/\bpath\s*[:=]\s*['"](\/[a-zA-Z0-9/_-]*)['"]/g)) {
        if (m[1] && !m[1].includes(':')) routes.add(m[1]);
      }
    } catch {
      // ignore
    }
  }

  for (const sitemap of ['public/sitemap.xml', 'sitemap.xml']) {
    try {
      const xml = await fs.readFile(path.join(resolvedRoot, sitemap), 'utf8');
      for (const m of xml.matchAll(/<loc>https?:\/\/[^/<]+(\/[^<]*)<\/loc>/gi)) {
        if (m[1]) routes.add(m[1]);
      }
    } catch {
      // ignore
    }
  }

  return Array.from(routes);
}

const BACKEND_SENSITIVE_CONTENT_RE =
  /(?:AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{20,}|sk-[A-Za-z0-9]{16,}|AIza[0-9A-Za-z_-]{20,}|BEGIN [A-Z ]*PRIVATE KEY|client_secret\s*[:=]\s*['"][^'"]+['"]|password\s*[:=]\s*['"][^'"]+['"])/i;

export interface BackendCodeSnippet {
  filePath: string;
  label: string;
  code: string;
}

export async function selectBackendCodeSnippets(
  workspacePath: string,
  maxSnippets = 3,
): Promise<BackendCodeSnippet[]> {
  const ctx = await collectProjectContext(workspacePath, { maxFiles: 18, maxExcerptChars: 4000 });
  const redactor = new RedactionEngine();
  const preferredCategories = new Set(['route', 'service', 'model', 'entrypoint']);

  const picked: BackendCodeSnippet[] = [];
  for (const ex of ctx.excerpts) {
    if (picked.length >= maxSnippets) break;
    if (!preferredCategories.has(ex.category)) continue;
    if (/\.(?:json|md|yaml|yml|toml)$/i.test(ex.filePath)) continue;

    const redacted = redactor.redactText(ex.excerpt);
    const lines = redacted
      .split(/\r?\n/)
      .filter((line) => !BACKEND_SENSITIVE_CONTENT_RE.test(line));

    // Focus around first meaningful symbol / route / class / function definition
    let startIdx = lines.findIndex((l) =>
      /(?:@app\.|router\.|app\.(?:get|post|put|delete)|export\s+(?:class|async\s+function|function)|class\s+\w+|def\s+\w+|func\s+\w+|@RestController|Route::)/i.test(
        l,
      ),
    );
    if (startIdx < 0) startIdx = 0;
    const concise = lines.slice(startIdx, startIdx + 24).join('\n').trim();
    if (concise.length < 30) continue;

    const categoryLabel =
      ex.category === 'route'
        ? 'API Route'
        : ex.category === 'service'
          ? 'Service Logic'
          : ex.category === 'model'
            ? 'Data Model'
            : 'Entry Point';

    picked.push({
      filePath: ex.filePath,
      label: categoryLabel,
      code: concise,
    });
  }
  return picked;
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

const CODE_KEYWORDS = new Set([
  'import', 'from', 'export', 'async', 'await', 'return', 'const', 'let', 'var',
  'function', 'class', 'interface', 'type', 'public', 'private', 'readonly', 'if',
  'else', 'elif', 'for', 'while', 'try', 'except', 'catch', 'finally', 'pass',
  'def', 'as', 'struct', 'func', 'package', 'using', 'namespace', 'new', 'raise',
  'throw', 'with', 'in', 'not', 'and', 'or', 'True', 'False', 'None', 'true',
  'false', 'null', 'undefined', 'void',
]);

function highlightCodeLine(line: string): string {
  // Single-pass tokenizer over raw source text so HTML tags are never re-matched
  const tokenRe = /(\/\/.*$|#.*$|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\b[A-Za-z_][A-Za-z0-9_]*\b|\b\d+(?:\.\d+)?\b)/g;
  let out = '';
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = tokenRe.exec(line)) !== null) {
    if (match.index > lastIndex) {
      out += escapeHtml(line.slice(lastIndex, match.index));
    }
    const tok = match[0];
    const esc = escapeHtml(tok);
    if (tok.startsWith('//') || tok.startsWith('#')) {
      out += `<span style="color:#6a9955;font-style:italic;">${esc}</span>`;
    } else if (tok.startsWith('"') || tok.startsWith("'") || tok.startsWith('`')) {
      out += `<span style="color:#ce9178;">${esc}</span>`;
    } else if (/^\d/.test(tok)) {
      out += `<span style="color:#b5cea8;">${esc}</span>`;
    } else if (CODE_KEYWORDS.has(tok)) {
      out += `<span style="color:#c586c0;">${esc}</span>`;
    } else if (/^[A-Z][A-Za-z0-9_]*$/.test(tok)) {
      out += `<span style="color:#4ec9b0;">${esc}</span>`;
    } else {
      const nextChar = line[match.index + tok.length];
      if (nextChar === '(') {
        out += `<span style="color:#dcdcaa;">${esc}</span>`;
      } else {
        out += `<span style="color:#9cdcfe;">${esc}</span>`;
      }
    }
    lastIndex = match.index + tok.length;
  }
  if (lastIndex < line.length) {
    out += escapeHtml(line.slice(lastIndex));
  }
  return out;
}

interface ExplorerEntry {
  name: string;
  isDir: boolean;
}

async function collectSafeExplorerEntries(workspacePath: string): Promise<ExplorerEntry[]> {
  try {
    const entries = await fs.readdir(workspacePath, { withFileTypes: true });
    const filtered = entries
      .filter((e) => {
        const lower = e.name.toLowerCase();
        if (lower.startsWith('.env') || lower === '.git' || lower === 'node_modules' || lower === 'venv' || lower === '.venv' || lower === '__pycache__' || lower === 'dist' || lower === 'build') {
          return false;
        }
        if (/(?:secret|credential|key\.properties|id_rsa|\.pem$|\.p12$)/i.test(lower)) {
          return false;
        }
        return true;
      })
      .map((e) => ({ name: e.name, isDir: e.isDirectory() }))
      .sort((a, b) => (a.isDir === b.isDir ? a.name.localeCompare(b.name) : a.isDir ? -1 : 1));
    return filtered.slice(0, 14);
  } catch {
    return [];
  }
}

function detectLanguageLabel(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.py') return 'Python';
  if (ext === '.ts' || ext === '.tsx') return 'TypeScript';
  if (ext === '.js' || ext === '.jsx') return 'JavaScript';
  if (ext === '.go') return 'Go';
  if (ext === '.rs') return 'Rust';
  if (ext === '.java') return 'Java';
  if (ext === '.cs') return 'C#';
  if (ext === '.php') return 'PHP';
  return 'Source';
}

function buildCodeCardHtml(
  snippet: BackendCodeSnippet,
  projectName: string,
  explorerEntries: ExplorerEntry[],
  allSnippets: BackendCodeSnippet[],
): string {
  const activeBase = path.basename(snippet.filePath);
  const parts = snippet.filePath.split(/[\\/]/).filter(Boolean);
  const breadcrumb = parts.join(' &nbsp;&rsaquo;&nbsp; ');
  const langLabel = detectLanguageLabel(snippet.filePath);

  const numberedLines = snippet.code
    .split('\n')
    .slice(0, 22)
    .map(
      (line, idx) =>
        `<div style="display:flex;gap:18px;line-height:1.52;"><span style="color:#6e7681;user-select:none;min-width:26px;text-align:right;font-size:12px;">${idx + 1}</span><span style="color:#d4d4d4;white-space:pre;">${highlightCodeLine(line)}</span></div>`,
    )
    .join('');

  const treeRows = (explorerEntries.length > 0
    ? explorerEntries
    : allSnippets.map((s) => ({ name: path.basename(s.filePath), isDir: false }))
  )
    .map((entry) => {
      const isSelected = !entry.isDir && entry.name === activeBase;
      const icon = entry.isDir
        ? '<span style="color:#90a4ae;font-size:11px;">&#9656;</span>'
        : '<span style="color:#519aba;font-size:11px;">&#9679;</span>';
      return `<div style="display:flex;align-items:center;gap:7px;padding:3px 12px 3px 18px;font-size:12px;${isSelected ? 'background:#37373d;color:#ffffff;font-weight:500;' : 'color:#cccccc;'}">${icon}<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(entry.name)}</span></div>`;
    })
    .join('');

  const tabBar = allSnippets
    .map((s) => {
      const name = path.basename(s.filePath);
      const isActive = s.filePath === snippet.filePath;
      return `<div style="display:flex;align-items:center;gap:6px;padding:0 14px;height:34px;font-size:12px;border-right:1px solid #252526;${isActive ? 'background:#1e1e1e;color:#ffffff;border-top:2px solid #007acc;' : 'background:#2d2d2d;color:#969696;'}"><span style="color:#519aba;font-size:10px;">&#9679;</span><span>${escapeHtml(name)}</span></div>`;
    })
    .join('');

  return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8" /><title>${escapeHtml(snippet.filePath)}</title></head>
<body style="margin:0;width:1280px;height:720px;display:flex;flex-direction:column;background:#1e1e1e;color:#cccccc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;overflow:hidden;">
  <!-- Top IDE Title Bar -->
  <div style="height:32px;background:#181818;border-bottom:1px solid #2b2b2b;display:flex;align-items:center;justify-content:space-between;padding:0 14px;flex-shrink:0;">
    <div style="display:flex;align-items:center;gap:7px;">
      <span style="width:11px;height:11px;border-radius:50%;background:#ff5f56;display:inline-block;"></span>
      <span style="width:11px;height:11px;border-radius:50%;background:#ffbd2e;display:inline-block;"></span>
      <span style="width:11px;height:11px;border-radius:50%;background:#27c93f;display:inline-block;"></span>
    </div>
    <div style="font-size:12px;color:#b8b8b8;">${escapeHtml(projectName)} &mdash; ${escapeHtml(activeBase)}</div>
    <div style="font-size:11px;color:#6b7280;">Dev2Share Capture</div>
  </div>

  <!-- Main Workspace Area -->
  <div style="flex:1;display:flex;min-height:0;overflow:hidden;">
    <!-- Activity Bar -->
    <div style="width:44px;background:#181818;border-right:1px solid #2b2b2b;display:flex;flex-direction:column;align-items:center;padding-top:12px;gap:18px;flex-shrink:0;color:#858585;font-size:15px;">
      <div style="color:#ffffff;border-left:2px solid #ffffff;width:100%;text-align:center;padding:2px 0;">&#128193;</div>
      <div>&#128269;</div>
      <div>&#9095;</div>
      <div>&#9654;</div>
    </div>

    <!-- Explorer Sidebar -->
    <div style="width:225px;background:#252526;border-right:1px solid #2b2b2b;display:flex;flex-direction:column;flex-shrink:0;overflow:hidden;">
      <div style="padding:8px 14px;font-size:11px;letter-spacing:0.06em;color:#bbbbbb;font-weight:600;">EXPLORER</div>
      <div style="padding:4px 10px;font-size:11px;font-weight:700;color:#cccccc;display:flex;align-items:center;gap:6px;background:#2a2d2e;">
        <span>&#9662;</span><span style="text-transform:uppercase;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(projectName)}</span>
      </div>
      <div style="padding-top:4px;overflow:hidden;">${treeRows}</div>
    </div>

    <!-- Editor + Integrated Terminal -->
    <div style="flex:1;display:flex;flex-direction:column;min-width:0;background:#1e1e1e;">
      <!-- Tabs -->
      <div style="height:35px;background:#252526;display:flex;align-items:center;border-bottom:1px solid #2b2b2b;flex-shrink:0;">
        ${tabBar}
      </div>
      <!-- Breadcrumb -->
      <div style="height:24px;padding:0 16px;display:flex;align-items:center;font-size:11.5px;color:#9e9e9e;background:#1e1e1e;border-bottom:1px solid #252526;flex-shrink:0;">
        ${breadcrumb}
      </div>
      <!-- Code View -->
      <div style="flex:1;padding:12px 18px;font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:12.8px;overflow:hidden;">
        ${numberedLines}
      </div>
      <!-- Integrated Terminal Panel -->
      <div style="height:128px;background:#181818;border-top:1px solid #2b2b2b;display:flex;flex-direction:column;flex-shrink:0;">
        <div style="display:flex;align-items:center;gap:18px;padding:6px 16px;font-size:11px;color:#858585;border-bottom:1px solid #252526;">
          <span>PROBLEMS</span><span>OUTPUT</span><span>DEBUG CONSOLE</span>
          <span style="color:#ffffff;border-bottom:1px solid #007acc;padding-bottom:3px;">TERMINAL</span>
          <span>PORTS</span>
        </div>
        <div style="padding:10px 16px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;color:#cccccc;">
          <span>dev@workspace ${escapeHtml(projectName)} % </span><span style="display:inline-block;width:7px;height:14px;background:#cccccc;vertical-align:middle;"></span>
        </div>
      </div>
    </div>
  </div>

  <!-- Bottom Status Bar -->
  <div style="height:22px;background:#181818;border-top:1px solid #2b2b2b;display:flex;align-items:center;justify-content:space-between;padding:0 12px;font-size:11px;color:#9e9e9e;flex-shrink:0;">
    <div style="display:flex;align-items:center;gap:14px;">
      <span>&#9095; main</span>
      <span>&#8855; 0 &nbsp;&#9888; 0</span>
    </div>
    <div style="display:flex;align-items:center;gap:14px;">
      <span>Ln 1, Col 1</span>
      <span>Spaces: 4</span>
      <span>UTF-8</span>
      <span>${escapeHtml(langLabel)}</span>
    </div>
  </div>
</body>
</html>`;
}

export async function renderBackendCodeVisuals(
  workspacePath: string,
  outDir: string,
  onProgress?: (percent: number, stageText: string) => void,
): Promise<ProjectMediaItem[]> {
  const snippets = await selectBackendCodeSnippets(workspacePath, 3);
  if (snippets.length === 0) return [];

  const explorerEntries = await collectSafeExplorerEntries(workspacePath);
  const backendDir = path.join(outDir, 'project-media', 'backend');
  await fs.mkdir(backendDir, { recursive: true });
  const projectName = path.basename(workspacePath);
  const items: ProjectMediaItem[] = [];

  onProgress?.(68, 'Rendering IDE-style backend code screenshots...');

  const browserPath = findBrowserExecutable();
  if (browserPath && typeof WebSocket !== 'undefined') {
    const profileDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dev2share-code-'));
    const server = http.createServer((req, res) => {
      const idx = Number((req.url ?? '/0').replace(/\D+/g, '')) || 0;
      const snip = snippets[Math.min(idx, snippets.length - 1)];
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(buildCodeCardHtml(snip, projectName, explorerEntries, snippets));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address();
    const port = addr && typeof addr !== 'string' ? addr.port : 0;

    const proc = childProcess.spawn(
      browserPath,
      [
        '--headless=new',
        '--disable-gpu',
        '--no-sandbox',
        '--remote-debugging-port=0',
        '--window-size=1280,720',
        `--user-data-dir=${profileDir}`,
        'about:blank',
      ],
      { stdio: ['ignore', 'ignore', 'pipe'] },
    );

    let cdp: SimpleCdpClient | null = null;
    try {
      const debugPort = await new Promise<number>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Browser timeout')), 6000);
        let buf = '';
        proc.stderr.on('data', (chunk) => {
          buf += String(chunk);
          const match = buf.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//);
          if (match) {
            clearTimeout(timer);
            resolve(Number(match[1]));
          }
        });
      });
      const targets = (await (await fetch(`http://127.0.0.1:${debugPort}/json`)).json()) as Array<{
        type: string;
        webSocketDebuggerUrl?: string;
      }>;
      const pageTarget = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      if (pageTarget?.webSocketDebuggerUrl && port > 0) {
        cdp = await SimpleCdpClient.connect(pageTarget.webSocketDebuggerUrl);
        await cdp.send('Page.enable');
        for (let i = 0; i < snippets.length; i++) {
          await cdp.send('Page.navigate', { url: `http://127.0.0.1:${port}/${i}` });
          await new Promise((r) => setTimeout(r, 350));
          const shot = await cdp.send<{ data: string }>('Page.captureScreenshot', { format: 'png' });
          const cleanName = snippets[i].filePath.replace(/[\\/]+/g, '_').replace(/[^a-zA-Z0-9_.-]/g, '');
          const outPath = path.join(backendDir, `code-${i + 1}-${cleanName}.png`);
          await fs.writeFile(outPath, Buffer.from(shot.data, 'base64'));
          items.push({
            id: crypto.createHash('sha1').update(`code:${outPath}`).digest('hex').slice(0, 12),
            name: `${snippets[i].label}: ${path.basename(snippets[i].filePath)}`,
            kind: 'image',
            source: 'uploaded',
            filePath: outPath,
            previewUri: '',
            selected: true,
            pageTitle: `${snippets[i].label} — ${snippets[i].filePath}`,
            captureStatus: 'code-visual',
          });
        }
      }
    } catch {
      // fall through to SVG fallback below if headless capture failed
    } finally {
      cdp?.close();
      server.close();
      try {
        proc.kill();
      } catch {
        // ignore
      }
      await fs.rm(profileDir, { recursive: true, force: true }).catch(() => {});
    }
  }

  // Fallback for headless environments without Chromium/Edge: emit clean SVG code visual cards
  if (items.length === 0) {
    for (let i = 0; i < snippets.length; i++) {
      const snip = snippets[i];
      const svgLines = snip.code
        .split('\n')
        .slice(0, 22)
        .map(
          (line, lIdx) =>
            `<text x="36" y="${96 + lIdx * 24}" fill="#e2e8f0" font-family="monospace" font-size="14">${escapeHtml(line.slice(0, 105))}</text>`,
        )
        .join('\n');
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="680" viewBox="0 0 1200 680">
  <rect width="1200" height="680" rx="16" fill="#0f172a"/>
  <rect x="20" y="20" width="1160" height="640" rx="14" fill="#111827" stroke="#334155"/>
  <text x="40" y="58" fill="#c4b5fd" font-family="sans-serif" font-size="16" font-weight="bold">${escapeHtml(snip.label)}: ${escapeHtml(snip.filePath)}</text>
  ${svgLines}
</svg>`;
      const cleanName = snip.filePath.replace(/[\\/]+/g, '_').replace(/[^a-zA-Z0-9_.-]/g, '');
      const outPath = path.join(backendDir, `code-${i + 1}-${cleanName}.svg`);
      await fs.writeFile(outPath, svg, 'utf8');
      items.push({
        id: crypto.createHash('sha1').update(`code:${outPath}`).digest('hex').slice(0, 12),
        name: `${snip.label}: ${path.basename(snip.filePath)}`,
        kind: 'image',
        source: 'uploaded',
        filePath: outPath,
        previewUri: '',
        selected: true,
        pageTitle: `${snip.label} — ${snip.filePath}`,
        captureStatus: 'code-visual',
      });
    }
  }

  return items;
}

function buildEnrichedEnv(): NodeJS.ProcessEnv {
  const extraDirs = [
    '/opt/homebrew/bin',
    '/usr/local/bin',
    path.dirname(process.execPath),
    process.env.HOME ? path.join(process.env.HOME, '.local', 'bin') : '',
  ].filter(Boolean);
  const currentPath = process.env.PATH ?? '';
  const merged = [...new Set([...currentPath.split(path.delimiter).filter(Boolean), ...extraDirs])].join(
    path.delimiter,
  );
  return { ...process.env, PATH: merged };
}

function resolveToolExecutable(tool: string): string {
  if (path.isAbsolute(tool) && existsSync(tool)) return tool;
  const searchDirs = [
    ...(process.env.PATH ?? '').split(path.delimiter).filter(Boolean),
    '/opt/homebrew/bin',
    '/usr/local/bin',
    path.dirname(process.execPath),
  ];
  for (const dir of searchDirs) {
    const candidate = path.join(dir, process.platform === 'win32' ? `${tool}.cmd` : tool);
    if (existsSync(candidate)) return candidate;
  }
  return tool;
}

async function resolveWebsiteProjectRoot(workspacePath: string): Promise<string> {
  const rootPkg = path.join(workspacePath, 'package.json');
  if (existsSync(rootPkg)) {
    try {
      const pkg = JSON.parse(await fs.readFile(rootPkg, 'utf8')) as {
        scripts?: Record<string, string>;
      };
      if (pkg.scripts?.dev || pkg.scripts?.start || pkg.scripts?.preview) {
        return workspacePath;
      }
    } catch {
      // ignore
    }
  }

  for (const sub of ['frontend', 'client', 'web', 'apps/web', 'apps/frontend', 'demo-job-portal']) {
    const candidateDir = path.join(workspacePath, sub);
    const subPkg = path.join(candidateDir, 'package.json');
    if (existsSync(subPkg)) {
      try {
        const pkg = JSON.parse(await fs.readFile(subPkg, 'utf8')) as {
          scripts?: Record<string, string>;
        };
        if (pkg.scripts?.dev || pkg.scripts?.start || pkg.scripts?.preview) {
          return candidateDir;
        }
      } catch {
        // ignore
      }
    }
  }
  return workspacePath;
}

async function startTemporaryWebsiteDevServer(
  workspacePath: string,
  onProgress?: (percent: number, stageText: string) => void,
  onRequestInstallDependencies?: (packageManager: string) => Promise<boolean>,
): Promise<{ url: string; close: () => void } | null> {
  const targetDir = await resolveWebsiteProjectRoot(workspacePath);
  const pkgPath = path.join(targetDir, 'package.json');
  const enrichedEnv = buildEnrichedEnv();
  let command: string | null = null;
  let args: string[] = [];

  if (existsSync(pkgPath)) {
    let scriptName: 'dev' | 'start' | 'preview' | null = null;
    try {
      const pkg = JSON.parse(await fs.readFile(pkgPath, 'utf8')) as {
        scripts?: Record<string, string>;
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
      };
      if (pkg.scripts?.dev) scriptName = 'dev';
      else if (pkg.scripts?.start) scriptName = 'start';
      else if (pkg.scripts?.preview) scriptName = 'preview';
    } catch {
      return null;
    }
    if (!scriptName) return null;

    const pm = existsSync(path.join(targetDir, 'pnpm-lock.yaml'))
      ? 'pnpm'
      : existsSync(path.join(targetDir, 'yarn.lock'))
        ? 'yarn'
        : 'npm';

    // Check dependencies before trying to boot server; ask user permission before installing
    if (!existsSync(path.join(targetDir, 'node_modules'))) {
      if (!onRequestInstallDependencies) {
        return null;
      }
      const approved = await onRequestInstallDependencies(pm);
      if (!approved) {
        return null;
      }
      onProgress?.(46, `Installing website dependencies with ${pm}...`);
      const installOk = await new Promise<boolean>((resolve) => {
        const inst = childProcess.spawn(resolveToolExecutable(pm), ['install'], {
          cwd: targetDir,
          env: enrichedEnv,
          stdio: 'ignore',
        });
        inst.once('exit', (code) => resolve(code === 0));
        inst.once('error', () => resolve(false));
      });
      if (!installOk) return null;
    }

    command = resolveToolExecutable(pm);
    args = ['run', scriptName];
    onProgress?.(50, `Starting ${pm} run ${scriptName} on localhost...`);
  } else if (existsSync(path.join(workspacePath, 'manage.py'))) {
    command = resolveToolExecutable('python3');
    args = ['manage.py', 'runserver', '127.0.0.1:8000'];
    onProgress?.(50, 'Starting Django development server on localhost...');
  }

  if (!command) return null;

  let proc: childProcess.ChildProcess;
  let spawnFailed = false;
  try {
    proc = childProcess.spawn(command, args, {
      cwd: targetDir,
      env: enrichedEnv,
      detached: process.platform !== 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    proc.on('error', () => {
      spawnFailed = true;
    });
  } catch {
    return null;
  }

  const killTree = () => {
    try {
      if (process.platform === 'win32' && proc.pid) {
        childProcess.spawn('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { stdio: 'ignore' });
      } else if (proc.pid) {
        process.kill(-proc.pid, 'SIGTERM');
      }
    } catch {
      try {
        proc.kill('SIGTERM');
      } catch {
        // ignore
      }
    }
  };

  let detectedUrl: string | null = null;
  const onOutput = (chunk: Buffer) => {
    const text = chunk.toString('utf8');
    const match = text.match(/https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0):\d{2,5}\/?/i);
    if (match?.[0]) {
      detectedUrl = match[0].replace('0.0.0.0', '127.0.0.1');
    }
  };
  proc.stdout?.on('data', onOutput);
  proc.stderr?.on('data', onOutput);

  const deadline = Date.now() + 25_000;
  while (Date.now() < deadline) {
    if (spawnFailed || proc.exitCode !== null) break;
    if (detectedUrl) {
      try {
        const res = await fetch(detectedUrl, { signal: AbortSignal.timeout(700) });
        if (res.status < 500) {
          return { url: detectedUrl, close: killTree };
        }
      } catch {
        // still booting
      }
    }
    const probed = await probeRunningDevServer(workspacePath, targetDir);
    if (probed) {
      return { url: probed, close: killTree };
    }
    await new Promise((r) => setTimeout(r, 500));
  }

  killTree();
  return null;
}

export interface AutoCaptureDetailedResult {
  items: ProjectMediaItem[];
  inaccessibleRoutes: Array<{ route: string; reason: string }>;
  warnings: string[];
}

export async function autoCaptureProjectMediaDetailed(
  workspacePath: string,
  options: {
    onProgress?: (percent: number, stageText: string) => void;
    projectType?: string;
    maxPages?: number;
    skipVideo?: boolean;
    skipProbeRunningDevServer?: boolean;
    onRequestInstallDependencies?: (packageManager: string) => Promise<boolean>;
    captureBackendIdeScreenshots?: (
      snippets: BackendCodeSnippet[],
      outDir: string,
    ) => Promise<ProjectMediaItem[]>;
  } = {},
): Promise<AutoCaptureDetailedResult> {
  const strategy = classifyMediaStrategy(options.projectType);
  const warnings: string[] = [];
  const inaccessibleRoutes: Array<{ route: string; reason: string }> = [];

  // Mobile apps use only the detected app logo, never auto-captured screenshots.
  if (strategy === 'mobile') {
    return { items: [], inaccessibleRoutes: [], warnings: [] };
  }

  // Unknown project type: do not invent screenshots or fake visuals.
  if (strategy === 'unknown') {
    warnings.push('Unknown project type: automatic screenshot capture skipped.');
    return { items: [], inaccessibleRoutes: [], warnings };
  }

  const outDir = path.join(
    os.tmpdir(),
    `dev2share-capture-${crypto.createHash('sha1').update(workspacePath).digest('hex').slice(0, 10)}`,
  );
  const websiteDir = path.join(outDir, 'project-media', 'website');
  await fs.mkdir(websiteDir, { recursive: true });

  const captured: ProjectMediaItem[] = [];
  let staticServer: { url: string; close: () => void } | null = null;

  try {
    // 1. Website / Full-stack / Extension UI strategy
    if (strategy === 'website' || strategy === 'fullstack') {
      const websiteRoot = await resolveWebsiteProjectRoot(workspacePath);
      const staticRoutes = await discoverStaticWebsiteRoutes(websiteRoot);
      const isExtensionProj =
        (options.projectType ?? '').toLowerCase() === 'vscode-extension' ||
        existsSync(path.join(workspacePath, 'apps', 'extension', 'dist', 'webview', 'index.js')) ||
        existsSync(path.join(workspacePath, 'apps', 'webview', 'dist', 'index.js')) ||
        existsSync(path.join(workspacePath, 'dist', 'webview', 'index.js'));

      const runningUrl =
        isExtensionProj || options.skipProbeRunningDevServer
          ? null
          : await probeRunningDevServer(workspacePath, websiteRoot);
      let targetUrl = runningUrl;
      if (!targetUrl && isExtensionProj) {
        staticServer = await startStaticPreviewServer(websiteRoot);
        targetUrl = staticServer?.url ?? null;
      }
      if (!targetUrl) {
        staticServer = await startTemporaryWebsiteDevServer(
          workspacePath,
          options.onProgress,
          options.onRequestInstallDependencies,
        );
        targetUrl = staticServer?.url ?? null;
      }
      if (!targetUrl) {
        staticServer = await startStaticPreviewServer(websiteRoot);
        targetUrl = staticServer?.url ?? null;
      }

      if (targetUrl) {
        let capture = await captureWebUrl(targetUrl, websiteDir, options.onProgress, {
          staticRoutes,
          maxPages: options.maxPages ?? 10,
          skipVideo: options.skipVideo,
        });
        if (capture.screenshotPaths.length === 0) {
          staticServer?.close();
          staticServer = await startStaticPreviewServer(workspacePath);
          if (staticServer?.url && staticServer.url !== targetUrl) {
            capture = await captureWebUrl(staticServer.url, websiteDir, options.onProgress, {
              staticRoutes,
              maxPages: options.maxPages ?? 10,
              skipVideo: options.skipVideo,
            });
          }
        }

        inaccessibleRoutes.push(...capture.inaccessibleRoutes);
        const pageMetaByPath = new Map(capture.capturedPages.map((p) => [p.filePath, p]));

        for (const shotPath of capture.screenshotPaths) {
          if (existsSync(shotPath)) {
            const meta = pageMetaByPath.get(shotPath);
            captured.push({
              id: crypto.createHash('sha1').update(`captured:${shotPath}`).digest('hex').slice(0, 12),
              name: path.basename(shotPath),
              kind: 'image',
              source: 'uploaded',
              filePath: shotPath,
              previewUri: '',
              selected: true,
              pageUrl: meta?.pageUrl,
              pageTitle: meta?.pageTitle,
              captureStatus: 'captured',
            });
          }
        }
        if (capture.videoPath && existsSync(capture.videoPath)) {
          captured.push({
            id: crypto.createHash('sha1').update(`captured:${capture.videoPath}`).digest('hex').slice(0, 12),
            name: path.basename(capture.videoPath),
            kind: 'video',
            source: 'uploaded',
            filePath: capture.videoPath,
            previewUri: '',
            selected: capture.screenshotPaths.length === 0,
            captureStatus: 'captured',
          });
        }
      } else {
        warnings.push('Website development server or built HTML could not be started automatically.');
      }
    }

    // 2. Backend & Full-stack code visual strategy: ONLY real IDE screenshots, never synthetic/created cards
    if (strategy === 'backend' || strategy === 'fullstack') {
      let codeVisuals: ProjectMediaItem[] = [];
      if (options.captureBackendIdeScreenshots) {
        const snippets = await selectBackendCodeSnippets(workspacePath, 3);
        if (snippets.length > 0) {
          options.onProgress?.(68, 'Capturing real IDE screenshots of non-sensitive backend files...');
          codeVisuals = await options.captureBackendIdeScreenshots(snippets, outDir).catch(() => []);
        }
        if (codeVisuals.length === 0) {
          warnings.push(
            'Real IDE screenshot was not captured. Enable Screen & System Audio Recording permission for your IDE in System Settings to capture real backend screenshots.',
          );
        }
      }
      if (codeVisuals.length > 0) {
        // Keep screenshots selected first for fullstack if already captured, otherwise select backend code visuals
        const hasWebsiteImages = captured.some((m) => m.kind === 'image');
        for (const visual of codeVisuals) {
          captured.push({
            ...visual,
            selected: !hasWebsiteImages,
          });
        }
      }
    }
  } finally {
    staticServer?.close();
  }

  return { items: captured, inaccessibleRoutes, warnings };
}

/**
 * Automatically captures project visuals using the project-type-aware strategy.
 */
export async function autoCaptureProjectMedia(
  workspacePath: string,
  onProgress?: (percent: number, stageText: string) => void,
  projectType?: string,
): Promise<ProjectMediaItem[]> {
  const res = await autoCaptureProjectMediaDetailed(workspacePath, {
    onProgress,
    projectType,
  });
  return res.items;
}
