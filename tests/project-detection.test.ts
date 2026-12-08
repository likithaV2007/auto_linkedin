import { describe, expect, it, afterEach } from 'vitest';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { scanWorkspace } from '@dev2linkedin/project-detection';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'd2l-detect-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) await fs.rm(dir, { recursive: true, force: true });
  }
});

describe('Project Detection Engine (Milestone 02)', () => {
  it('detects React + TypeScript + Git + README', async () => {
    const root = await makeTempDir();
    await fs.writeFile(
      path.join(root, 'package.json'),
      JSON.stringify({
        name: 'my-react-app',
        dependencies: { react: '^19.0.0' },
        devDependencies: { typescript: '^5.7.0' },
      }),
    );
    await fs.writeFile(path.join(root, 'README.md'), '# My React App\n\nA fast developer dashboard.');
    await fs.mkdir(path.join(root, '.git'));
    await fs.writeFile(path.join(root, '.git', 'HEAD'), 'ref: refs/heads/main\n');
    await fs.writeFile(
      path.join(root, '.git', 'config'),
      '[remote "origin"]\n\turl = https://user:secret@github.com/org/repo.git\n',
    );

    const results = await scanWorkspace(root, 'ws-1');
    expect(results).toHaveLength(1);
    expect(results[0].projectType).toBe('react');
    expect(results[0].languages).toContain('TypeScript');
    expect(results[0].frameworks).toContain('React');
    expect(results[0].gitBranch).toBe('main');
    expect(results[0].gitRemote).toBe('https://github.com/org/repo.git');
    expect(results[0].readmeSummary).toContain('A fast developer dashboard.');
    expect(results[0].confidence).toBe(100);
  });

  it('detects Next.js, Vue, Angular, Flutter, Python, Java, Rust, Go, PHP, and .NET', async () => {
    const root = await makeTempDir();
    const ecosystems: Array<{ dir: string; file: string; content: string; expectedType: string }> = [
      { dir: 'next-app', file: 'package.json', content: '{"dependencies":{"next":"15.0.0","react":"19.0.0"}}', expectedType: 'nextjs' },
      { dir: 'vue-app', file: 'package.json', content: '{"dependencies":{"vue":"3.5.0"}}', expectedType: 'vue' },
      { dir: 'ng-app', file: 'package.json', content: '{"dependencies":{"@angular/core":"19.0.0"}}', expectedType: 'angular' },
      { dir: 'flutter-app', file: 'pubspec.yaml', content: 'name: my_flutter\ndependencies:\n  flutter:\n    sdk: flutter\n', expectedType: 'flutter' },
      { dir: 'fastapi-app', file: 'requirements.txt', content: 'fastapi==0.115.0\nuvicorn\n', expectedType: 'fastapi' },
      { dir: 'spring-app', file: 'pom.xml', content: '<project><dependencies><dependency>spring-boot</dependency></dependencies></project>', expectedType: 'spring-boot' },
      { dir: 'rust-app', file: 'Cargo.toml', content: '[package]\nname = "rust_cli"\n', expectedType: 'rust' },
      { dir: 'go-app', file: 'go.mod', content: 'module github.com/acme/gosvc\n', expectedType: 'go' },
      { dir: 'laravel-app', file: 'composer.json', content: '{"name":"acme/web","require":{"laravel/framework":"^11.0"}}', expectedType: 'laravel' },
      { dir: 'dotnet-app', file: 'MyApp.csproj', content: '<Project Sdk="Microsoft.NET.Sdk"></Project>', expectedType: 'csharp' },
    ];

    for (const eco of ecosystems) {
      const sub = path.join(root, eco.dir);
      await fs.mkdir(sub);
      await fs.writeFile(path.join(sub, eco.file), eco.content);
    }

    const results = await scanWorkspace(root, 'ws-multi');
    const types = results.map((r) => r.projectType);
    for (const eco of ecosystems) {
      expect(types).toContain(eco.expectedType);
    }
  });

  it('never scans node_modules or untrusted workspaces and handles malformed manifests', async () => {
    const root = await makeTempDir();
    await fs.writeFile(path.join(root, 'package.json'), '{ invalid json');
    await fs.mkdir(path.join(root, 'node_modules', 'hidden-pkg'), { recursive: true });
    await fs.writeFile(
      path.join(root, 'node_modules', 'hidden-pkg', 'package.json'),
      '{"name":"hidden-pkg"}',
    );

    const results = await scanWorkspace(root, 'ws-sec');
    expect(results).toHaveLength(1);
    expect(results[0].warnings[0]).toContain('Malformed package.json');

    const untrusted = await scanWorkspace(root, 'ws-sec', { trusted: false });
    expect(untrusted).toEqual([]);
  });

  it('handles empty workspaces cleanly', async () => {
    const root = await makeTempDir();
    const results = await scanWorkspace(root, 'ws-empty');
    expect(results).toEqual([]);
  });
});
