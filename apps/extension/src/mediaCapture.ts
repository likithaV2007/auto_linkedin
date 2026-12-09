import * as childProcess from 'node:child_process';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as http from 'node:http';
import * as os from 'node:os';
import * as path from 'node:path';
import type { ProjectMediaItem } from '@dev2linkedin/shared-types';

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
  const candidates =
    process.platform === 'win32'
      ? [
          'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
          'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
          'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
        ]
      : process.platform === 'darwin'
        ? [
            '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
            '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
          ]
        : ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/microsoft-edge'];

  return candidates.find((p) => existsSync(p)) ?? null;
}

async function probeRunningDevServer(): Promise<string | null> {
  for (const host of ['127.0.0.1', 'localhost']) {
    for (const port of COMMON_DEV_PORTS) {
      const url = `http://${host}:${port}/`;
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 250);
        const res = await fetch(url, { signal: controller.signal });
        clearTimeout(timer);
        if (res.ok) return url;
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
): Promise<{ screenshotPaths: string[]; videoPath?: string }> {
  const browserPath = findBrowserExecutable();
  if (!browserPath || typeof WebSocket === 'undefined') {
    return { screenshotPaths: [] };
  }

  const profileDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dev2share-cdp-'));
  const proc = childProcess.spawn(
    browserPath,
    [
      '--headless=new',
      '--disable-gpu',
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
      return { screenshotPaths: [] };
    }

    cdp = await SimpleCdpClient.connect(pageTarget.webSocketDebuggerUrl);
    onProgress?.(35, 'Loading project UI for screenshot capture...');
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Page.navigate', { url });
    await new Promise((r) => setTimeout(r, 1500));

    const loadCheck = await cdp.send<{ result?: { value?: boolean } }>('Runtime.evaluate', {
      returnByValue: true,
      expression: `(() => {
        const href = window.location.href || '';
        const text = (document.body && document.body.innerText) || '';
        return href.startsWith('chrome-error://') || text.includes("This site can't be reached") || text.includes('ERR_CONNECTION_REFUSED');
      })()`,
    });
    if (loadCheck.result?.value) {
      return { screenshotPaths: [] };
    }

    onProgress?.(45, 'Capturing project screenshots...');

    const MAX_SCREENSHOTS = 8;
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

    // 1. Discover initial page title/tab name, same-origin routes, and SPA nav/tab buttons
    const discovered = await cdp.send<{
      result?: { value?: { firstTabLabel: string; links: Array<{ url: string; label: string }>; tabCount: number } };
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
        return { firstTabLabel, links: links.slice(0, 7), tabCount: tabButtons.length };
      })()`,
    });

    const firstLabel = discovered.result?.value?.firstTabLabel || 'Home Page';
    const routeLinks = discovered.result?.value?.links ?? [];
    const tabCount = discovered.result?.value?.tabCount ?? 0;

    // 2. Capture landing/home page
    const heroShot = await cdp.send<{ data: string }>('Page.captureScreenshot', { format: 'png' });
    const heroPath = path.join(outDir, makeSafeName(routeLinks.length > 0 ? 'Home Page' : firstLabel, 'Home Page'));
    await fs.writeFile(heroPath, Buffer.from(heroShot.data, 'base64'));
    screenshotPaths.push(heroPath);
    videoFrames.push(heroShot.data);

    if (routeLinks.length > 0) {
      for (let i = 0; i < routeLinks.length && screenshotPaths.length < MAX_SCREENSHOTS; i++) {
        const route = routeLinks[i];
        await cdp.send('Page.navigate', { url: route.url });
        await new Promise((r) => setTimeout(r, 1000));
        const routeErr = await cdp.send<{ result?: { value?: boolean } }>('Runtime.evaluate', {
          returnByValue: true,
          expression: `window.location.href.startsWith('chrome-error://')`,
        });
        if (routeErr.result?.value) continue;
        const shot = await cdp.send<{ data: string }>('Page.captureScreenshot', { format: 'png' });
        const shotPath = path.join(outDir, makeSafeName(route.label, `Page ${screenshotPaths.length + 1}`));
        await fs.writeFile(shotPath, Buffer.from(shot.data, 'base64'));
        screenshotPaths.push(shotPath);
        videoFrames.push(shot.data);
        onProgress?.(Math.min(72, 48 + i * 5), `Captured ${path.basename(shotPath)}...`);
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
        const shotPath = path.join(
          outDir,
          makeSafeName(labelRes.result?.value || `View ${i + 1}`, `View ${i + 1}`),
        );
        await fs.writeFile(shotPath, Buffer.from(shot.data, 'base64'));
        screenshotPaths.push(shotPath);
        videoFrames.push(shot.data);
        onProgress?.(Math.min(72, 48 + i * 8), `Captured ${path.basename(shotPath)}...`);
      }
    }

    // If still only 1 page (single-page site), capture scrolled + mobile responsive views
    if (screenshotPaths.length === 1) {
      await cdp.send('Runtime.evaluate', {
        expression: `window.scrollTo({ top: Math.max(200, document.body.scrollHeight * 0.45), behavior: 'instant' });`,
      });
      await new Promise((r) => setTimeout(r, 300));
      const scrollShot = await cdp.send<{ data: string }>('Page.captureScreenshot', { format: 'png' });
      const scrollPath = path.join(outDir, makeSafeName('Scrolled View', 'Scrolled View'));
      await fs.writeFile(scrollPath, Buffer.from(scrollShot.data, 'base64'));
      screenshotPaths.push(scrollPath);
      videoFrames.push(scrollShot.data);

      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width: 390,
        height: 844,
        deviceScaleFactor: 2,
        mobile: true,
      });
      await cdp.send('Runtime.evaluate', { expression: `window.scrollTo(0, 0);` });
      await new Promise((r) => setTimeout(r, 350));
      const mobileShot = await cdp.send<{ data: string }>('Page.captureScreenshot', { format: 'png' });
      const mobilePath = path.join(outDir, makeSafeName('Mobile View', 'Mobile View'));
      await fs.writeFile(mobilePath, Buffer.from(mobileShot.data, 'base64'));
      screenshotPaths.push(mobilePath);
      await cdp.send('Emulation.clearDeviceMetricsOverride');
    }

    // Record full-process interactive walkthrough (~24s: 48 frames x 500ms)
    onProgress?.(78, 'Recording full-process walkthrough demo video...');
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

    return { screenshotPaths, videoPath };
  } catch {
    return { screenshotPaths };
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

async function captureDesktopScreenshotWindows(outDir: string, fileName: string): Promise<string | undefined> {
  if (process.platform !== 'win32') return undefined;
  const targetPath = path.join(outDir, fileName);
  const script = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$bounds = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$bmp = New-Object System.Drawing.Bitmap($bounds.Width, $bounds.Height)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($bounds.Location, [System.Drawing.Point]::Empty, $bounds.Size)
$bmp.Save('${targetPath.replace(/'/g, "''")}', [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose()
$bmp.Dispose()
`.trim();

  return new Promise((resolve) => {
    childProcess.execFile(
      'powershell',
      ['-NoProfile', '-NonInteractive', '-Command', script],
      { timeout: 4000 },
      (err) => {
        resolve(!err && existsSync(targetPath) ? targetPath : undefined);
      },
    );
  });
}

async function startTemporaryWebsiteDevServer(
  workspacePath: string,
  onProgress?: (percent: number, stageText: string) => void,
): Promise<{ url: string; close: () => void } | null> {
  const pkgPath = path.join(workspacePath, 'package.json');
  if (!existsSync(pkgPath)) return null;

  let scriptName: 'dev' | 'start' | null = null;
  try {
    const pkg = JSON.parse(await fs.readFile(pkgPath, 'utf8')) as {
      scripts?: Record<string, string>;
    };
    if (pkg.scripts?.dev) scriptName = 'dev';
    else if (pkg.scripts?.start) scriptName = 'start';
  } catch {
    return null;
  }
  if (!scriptName) return null;

  const pm = existsSync(path.join(workspacePath, 'pnpm-lock.yaml'))
    ? 'pnpm'
    : existsSync(path.join(workspacePath, 'yarn.lock'))
      ? 'yarn'
      : 'npm';

  onProgress?.(32, `Starting ${pm} run ${scriptName} on localhost...`);

  const proc = childProcess.spawn(pm, ['run', scriptName], {
    cwd: workspacePath,
    detached: process.platform !== 'win32',
    stdio: ['ignore', 'pipe', 'pipe'],
  });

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
    const match = text.match(/https?:\/\/(?:localhost|127\.0\.0\.1):\d{2,5}\/?/i);
    if (match?.[0]) {
      detectedUrl = match[0];
    }
  };
  proc.stdout?.on('data', onOutput);
  proc.stderr?.on('data', onOutput);

  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    if (proc.exitCode !== null) break;
    if (detectedUrl) {
      try {
        const res = await fetch(detectedUrl, { signal: AbortSignal.timeout(500) });
        if (res.ok) {
          return { url: detectedUrl, close: killTree };
        }
      } catch {
        // still booting
      }
    }
    const probed = await probeRunningDevServer();
    if (probed) {
      return { url: probed, close: killTree };
    }
    await new Promise((r) => setTimeout(r, 500));
  }

  killTree();
  return null;
}

/**
 * Automatically captures multiple screenshots and a 10-second demo video for websites/extensions.
 */
export async function autoCaptureProjectMedia(
  workspacePath: string,
  onProgress?: (percent: number, stageText: string) => void,
  projectType?: string,
): Promise<ProjectMediaItem[]> {
  // Mobile apps should use only the detected app logo, not auto-captured web/card screenshots.
  if (projectType && ['flutter', 'dart', 'mobile-app'].includes(projectType.toLowerCase())) {
    return [];
  }
  const outDir = path.join(
    os.tmpdir(),
    `dev2share-capture-${crypto.createHash('sha1').update(workspacePath).digest('hex').slice(0, 10)}`,
  );
  await fs.mkdir(outDir, { recursive: true });

  const captured: ProjectMediaItem[] = [];
  let staticServer: { url: string; close: () => void } | null = null;
  const isWebsiteProject =
    projectType &&
    ['website', 'react', 'nextjs', 'vue', 'angular'].includes(projectType.toLowerCase());

  try {
    const runningUrl = await probeRunningDevServer();
    let targetUrl = runningUrl;
    if (!targetUrl && isWebsiteProject) {
      staticServer = await startTemporaryWebsiteDevServer(workspacePath, onProgress);
      targetUrl = staticServer?.url ?? null;
    }
    if (!targetUrl) {
      staticServer = await startStaticPreviewServer(workspacePath);
      targetUrl = staticServer?.url ?? null;
    }

    if (targetUrl) {
      let { screenshotPaths, videoPath } = await captureWebUrl(targetUrl, outDir, onProgress);
      if (screenshotPaths.length === 0) {
        staticServer?.close();
        staticServer = await startStaticPreviewServer(workspacePath);
        if (staticServer?.url && staticServer.url !== targetUrl) {
          ({ screenshotPaths, videoPath } = await captureWebUrl(staticServer.url, outDir, onProgress));
        }
      }
      for (const shotPath of screenshotPaths) {
        if (existsSync(shotPath)) {
          captured.push({
            id: crypto.createHash('sha1').update(`captured:${shotPath}`).digest('hex').slice(0, 12),
            name: path.basename(shotPath),
            kind: 'image',
            source: 'uploaded',
            filePath: shotPath,
            previewUri: '',
            selected: true,
          });
        }
      }
      if (videoPath && existsSync(videoPath)) {
        captured.push({
          id: crypto.createHash('sha1').update(`captured:${videoPath}`).digest('hex').slice(0, 12),
          name: path.basename(videoPath),
          kind: 'video',
          source: 'uploaded',
          filePath: videoPath,
          previewUri: '',
          selected: screenshotPaths.length === 0,
        });
      }
    } else {
      const ideShot = await captureDesktopScreenshotWindows(outDir, 'ide-screenshot.png');
      if (ideShot) {
        captured.push({
          id: crypto.createHash('sha1').update(`captured:${ideShot}`).digest('hex').slice(0, 12),
          name: path.basename(ideShot),
          kind: 'image',
          source: 'uploaded',
          filePath: ideShot,
          previewUri: '',
          selected: true,
        });
      }
    }
  } finally {
    staticServer?.close();
  }

  return captured;
}
