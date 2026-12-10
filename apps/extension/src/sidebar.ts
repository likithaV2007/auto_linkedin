import * as vscode from 'vscode';
import * as crypto from 'node:crypto';
import type { NavSectionId } from '@dev2linkedin/shared-types';

export interface SidebarViewState {
  activeSection: NavSectionId | null;
  linkedinConnected: boolean;
  linkedinMemberName: string | null;
  projectName: string | null;
  version: string;
}

export class Dev2LinkedInSidebarProvider implements vscode.WebviewViewProvider {
  public static readonly viewType = 'dev2linkedin.navigationView';
  private view?: vscode.WebviewView;
  private state: SidebarViewState = {
    activeSection: null,
    linkedinConnected: false,
    linkedinMemberName: null,
    projectName: null,
    version: '0.1.0',
  };

  constructor(
    private readonly extensionVersion = '0.1.0',
    private readonly extensionUri?: vscode.Uri,
  ) {
    this.state.version = extensionVersion;
  }

  public resolveWebviewView(webviewView: vscode.WebviewView): void {
    this.view = webviewView;
    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: this.extensionUri ? [this.extensionUri] : undefined,
    };

    webviewView.webview.onDidReceiveMessage((msg: { type?: string; section?: NavSectionId }) => {
      if (msg?.type === 'navigate' && msg.section) {
        this.state.activeSection = msg.section;
        this.postState();
        void vscode.commands.executeCommand('dev2linkedin.navigateToSection', msg.section);
      } else if (msg?.type === 'analyseProject') {
        void vscode.commands.executeCommand('dev2linkedin.analyseProject');
      } else if (msg?.type === 'ready') {
        this.postState();
      }
    });

    webviewView.webview.html = this.getHtml(webviewView.webview);
  }

  public updateState(partial: Partial<SidebarViewState>): void {
    this.state = { ...this.state, ...partial };
    this.postState();
  }

  private postState(): void {
    if (this.view) {
      void this.view.webview.postMessage({ type: 'state', payload: this.state });
    }
  }

  private getHtml(webview: vscode.Webview): string {
    const nonce = crypto.randomBytes(16).toString('base64');
    const logoUri = this.extensionUri
      ? webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, 'logo.png')).toString()
      : '';
    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; img-src ${webview.cspSource} data:; script-src 'nonce-${nonce}';" />
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      background: #101321;
      color: #F8FAFC;
      font-family: Inter, system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      min-height: 100vh;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      padding: 16px 12px;
      position: relative;
      overflow-x: hidden;
    }
    .glow {
      position: fixed;
      bottom: -40px;
      left: -40px;
      width: 220px;
      height: 220px;
      background: radial-gradient(circle, rgba(139,92,246,0.28) 0%, rgba(16,19,33,0) 70%);
      pointer-events: none;
      z-index: 0;
    }
    .top { position: relative; z-index: 1; }
    .brand {
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 4px 4px 12px;
    }
    .logo {
      width: 64px;
      height: 64px;
      border-radius: 14px;
      background: transparent;
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
      overflow: hidden;
    }
    .brand-title-row {
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .brand-name {
      font-size: 14px;
      font-weight: 700;
      letter-spacing: -0.01em;
      color: #F8FAFC;
    }
    .version-pill {
      font-size: 10px;
      font-weight: 600;
      color: #22C55E;
      background: rgba(34, 197, 94, 0.14);
      border: 1px solid rgba(34, 197, 94, 0.32);
      padding: 1px 6px;
      border-radius: 9999px;
    }
    .brand-sub {
      font-size: 11px;
      color: #94A3B8;
      margin-top: 2px;
    }
    .tagline {
      text-align: center;
      font-size: 11px;
      color: #94A3B8;
      padding: 8px 0 4px;
      letter-spacing: 0.04em;
    }
    .project-pill {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 8px 10px;
      margin-bottom: 12px;
      border-radius: 10px;
      border: 1px solid #292F45;
      background: rgba(21, 26, 43, 0.9);
      font-size: 11.5px;
    }
    .project-label {
      color: #94A3B8;
      font-size: 10px;
      text-transform: uppercase;
      letter-spacing: 0.04em;
    }
    .project-name {
      color: #F8FAFC;
      font-weight: 600;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .analyse-btn {
      width: 100%;
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
      padding: 10px 12px;
      margin-top: 12px;
      border-radius: 12px;
      border: 1px solid rgba(139, 92, 246, 0.55);
      background: linear-gradient(135deg, #8B5CF6 0%, #4F46E5 100%);
      color: #FFFFFF;
      font-size: 12.5px;
      font-weight: 600;
      cursor: pointer;
      box-shadow: 0 4px 14px rgba(139, 92, 246, 0.3);
      transition: opacity 0.15s ease;
    }
    .analyse-btn:hover { opacity: 0.92; }
    .nav {
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .nav-btn {
      position: relative;
      width: 100%;
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 10px 12px;
      border-radius: 12px;
      border: 1px solid transparent;
      background: transparent;
      color: #94A3B8;
      font-size: 12.5px;
      font-weight: 500;
      cursor: pointer;
      text-align: left;
      transition: all 0.15s ease;
    }
    .nav-btn:hover {
      color: #F8FAFC;
      background: rgba(27, 32, 52, 0.85);
    }
    .nav-btn.active {
      color: #F8FAFC;
      font-weight: 600;
      background: linear-gradient(90deg, rgba(139, 92, 246, 0.32) 0%, rgba(79, 70, 229, 0.16) 100%);
      border-color: rgba(139, 92, 246, 0.48);
      box-shadow: 0 4px 14px rgba(139, 92, 246, 0.18);
    }
    .nav-btn.active::before {
      content: '';
      position: absolute;
      left: 0;
      top: 8px;
      bottom: 8px;
      width: 3px;
      border-radius: 0 4px 4px 0;
      background: #8B5CF6;
    }
    .nav-icon {
      width: 16px;
      height: 16px;
      flex-shrink: 0;
    }
    .nav-btn.active .nav-icon {
      color: #A78BFA;
    }
    .dot-connected {
      margin-left: auto;
      width: 8px;
      height: 8px;
      border-radius: 9999px;
      background: #22C55E;
      box-shadow: 0 0 8px rgba(34, 197, 94, 0.7);
      display: none;
    }
    .dot-connected.visible { display: inline-block; }
    .footer-card {
      position: relative;
      z-index: 1;
      margin-top: 16px;
      border-radius: 12px;
      border: 1px solid #292F45;
      background: rgba(21, 26, 43, 0.9);
      padding: 12px;
      display: flex;
      align-items: center;
      gap: 10px;
    }
    .footer-icon {
      width: 30px;
      height: 30px;
      border-radius: 9px;
      background: rgba(139, 92, 246, 0.16);
      color: #A78BFA;
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .footer-text {
      font-size: 11px;
      line-height: 1.4;
      color: #CBD5E1;
    }
    .footer-sub {
      font-size: 10px;
      color: #94A3B8;
      margin-top: 2px;
    }
  </style>
</head>
<body>
  <div class="glow"></div>

  <div class="top">
    <div class="brand">
      <div class="logo">
        ${
          logoUri
            ? `<img src="${logoUri}" alt="Dev2Share logo" style="width:100%;height:100%;object-fit:cover;border-radius:11px;" />`
            : `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z" fill="rgba(255,255,255,0.22)" /></svg>`
        }
      </div>
      <div>
        <div class="brand-title-row">
          <span class="brand-name">Dev2Share</span>
          <span class="version-pill" id="version-pill">v0.1.0</span>
        </div>
        <div class="brand-sub">Antigravity Extension</div>
      </div>
    </div>

    <div class="project-pill">
      <div style="min-width:0;flex:1;">
        <div class="project-label">Current Project</div>
        <div class="project-name" id="project-name">No workspace open</div>
      </div>
    </div>

    <nav class="nav" aria-label="Dev2Share sidebar">
      <button type="button" class="nav-btn" data-section="project-analysis">
        <svg class="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.93a2 2 0 0 1-1.66-.9l-.82-1.2A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13c0 1.1.9 2 2 2Z" />
          <circle cx="12" cy="13" r="2.5" />
          <path d="m14 15 1.5 1.5" />
        </svg>
        <span>Project Analysis</span>
      </button>

      <button type="button" class="nav-btn" data-section="post-studio">
        <svg class="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="m22 2-7 20-4-9-9-4Z" />
          <path d="M22 2 11 13" />
        </svg>
        <span>Preview &amp; Publish</span>
      </button>

      <button type="button" class="nav-btn" data-section="linkedin-settings">
        <svg class="nav-icon" viewBox="0 0 24 24" fill="currentColor">
          <path d="M19 3a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h14m-.5 15.5v-5.3a3.26 3.26 0 0 0-3.26-3.26c-.85 0-1.84.52-2.28 1.3v-1.11h-2.79v8.37h2.79v-4.93c0-.77.62-1.4 1.39-1.4a1.4 1.4 0 0 1 1.4 1.4v4.93h2.75M6.88 8.56a1.68 1.68 0 0 0 1.68-1.68c0-.93-.75-1.69-1.68-1.69a1.69 1.69 0 0 0-1.69 1.69c0 .93.76 1.68 1.69 1.68m1.39 9.94v-8.37H5.5v8.37h2.77z" />
        </svg>
        <span>LinkedIn Account</span>
        <span class="dot-connected" id="li-dot"></span>
      </button>

      <button type="button" class="nav-btn" data-section="help-support">
        <svg class="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <circle cx="12" cy="12" r="10" />
          <path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" />
          <path d="M12 17h.01" />
        </svg>
        <span>Help &amp; Support</span>
      </button>
    </nav>

    <button type="button" class="analyse-btn" id="analyse-btn">
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8" />
        <path d="M21 3v5h-5" />
      </svg>
      <span>Analyse Project</span>
    </button>
  </div>

  <div style="position:relative;z-index:1;">
    <div class="tagline">Analyze &bull; Create &bull; Publish</div>
    <div class="footer-card" style="margin-top:6px;">
      <div class="footer-icon">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09z" />
          <path d="m12 15-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2z" />
          <path d="M9 12H4s.55-3.03 2-4c1.62-1.08 5 0 5 0" />
          <path d="M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5" />
        </svg>
      </div>
      <div>
        <div class="footer-text" id="footer-title">Developed by Likitha</div>
        <div class="footer-sub" id="footer-sub">Not connected</div>
      </div>
    </div>
  </div>

  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();
    const buttons = document.querySelectorAll('.nav-btn');
    buttons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const section = btn.getAttribute('data-section');
        if (section) {
          vscode.postMessage({ type: 'navigate', section });
        }
      });
    });

    const analyseBtn = document.getElementById('analyse-btn');
    if (analyseBtn) {
      analyseBtn.addEventListener('click', () => {
        vscode.postMessage({ type: 'analyseProject' });
      });
    }

    window.addEventListener('message', (event) => {
      const msg = event.data;
      if (!msg || msg.type !== 'state' || !msg.payload) return;
      const s = msg.payload;
      buttons.forEach((btn) => {
        btn.classList.toggle('active', btn.getAttribute('data-section') === s.activeSection);
      });
      const projEl = document.getElementById('project-name');
      if (projEl) projEl.textContent = s.projectName || 'No workspace open';
      const pill = document.getElementById('version-pill');
      if (pill && s.version) pill.textContent = 'v' + s.version;
      const dot = document.getElementById('li-dot');
      if (dot) dot.classList.toggle('visible', Boolean(s.linkedinConnected));
      const sub = document.getElementById('footer-sub');
      if (sub) {
        sub.textContent = s.linkedinConnected
          ? 'Connected as ' + (s.linkedinMemberName || 'LinkedIn Member')
          : 'Click LinkedIn Account to sign in';
      }
    });

    vscode.postMessage({ type: 'ready' });
  </script>
</body>
</html>`;
  }
}
