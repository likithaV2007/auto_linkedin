import * as vscode from 'vscode';
import type { LogLevel } from '@dev2linkedin/configuration';

const LEVEL_PRIORITY: Record<LogLevel, number> = {
  debug: 0,
  info: 1,
  warn: 2,
  error: 3,
};

export class ExtensionLogger implements vscode.Disposable {
  private readonly channel: vscode.OutputChannel;
  private level: LogLevel;

  constructor(name = 'Dev2LinkedIn', initialLevel: LogLevel = 'info') {
    this.channel = vscode.window.createOutputChannel(name);
    this.level = initialLevel;
  }

  public setLevel(level: LogLevel): void {
    this.level = level;
  }

  public debug(message: string, meta?: unknown): void {
    this.log('debug', message, meta);
  }

  public info(message: string, meta?: unknown): void {
    this.log('info', message, meta);
  }

  public warn(message: string, meta?: unknown): void {
    this.log('warn', message, meta);
  }

  public error(message: string, err?: unknown): void {
    const detail = err instanceof Error ? `${err.message}${err.stack ? `\n${err.stack}` : ''}` : err;
    this.log('error', message, detail);
  }

  private log(level: LogLevel, message: string, meta?: unknown): void {
    if (LEVEL_PRIORITY[level] < LEVEL_PRIORITY[this.level]) {
      return;
    }
    const timestamp = new Date().toISOString();
    const suffix = meta !== undefined ? ` | ${typeof meta === 'string' ? meta : JSON.stringify(meta)}` : '';
    this.channel.appendLine(`[${timestamp}] [${level.toUpperCase()}] ${message}${suffix}`);
  }

  public show(): void {
    this.channel.show(true);
  }

  public dispose(): void {
    this.channel.dispose();
  }
}
