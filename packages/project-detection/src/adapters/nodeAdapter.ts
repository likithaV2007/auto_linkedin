import * as path from 'node:path';
import type { PartialProjectDetection, ProjectDetector } from '../types';
import { safeReadTextFile } from '../security';

export class NodeProjectDetector implements ProjectDetector {
  public readonly id = 'node';
  public readonly ecosystem = 'Node.js / JavaScript / TypeScript';

  public async detect(projectRoot: string, filesInDir: string[]): Promise<PartialProjectDetection | null> {
    if (!filesInDir.includes('package.json')) {
      return null;
    }

    const warnings: string[] = [];
    const raw = await safeReadTextFile(projectRoot, path.join(projectRoot, 'package.json'));
    if (!raw) {
      return {
        projectType: 'nodejs',
        languages: ['JavaScript'],
        frameworks: [],
        dependencies: [],
        detectedFiles: ['package.json'],
        confidenceBoost: 40,
        warnings: ['package.json could not be read or exceeded size limit.'],
      };
    }

    let pkg: Record<string, unknown>;
    try {
      pkg = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return {
        projectType: 'nodejs',
        languages: ['JavaScript'],
        frameworks: [],
        dependencies: [],
        detectedFiles: ['package.json'],
        confidenceBoost: 30,
        warnings: ['Malformed package.json: failed to parse JSON.'],
      };
    }

    const depsObj = {
      ...(typeof pkg.dependencies === 'object' && pkg.dependencies !== null ? pkg.dependencies : {}),
      ...(typeof pkg.devDependencies === 'object' && pkg.devDependencies !== null ? pkg.devDependencies : {}),
    } as Record<string, unknown>;

    const dependencies = Object.keys(depsObj);
    const frameworks: string[] = [];
    let projectType = 'nodejs';

    const enginesObj =
      typeof pkg.engines === 'object' && pkg.engines !== null
        ? (pkg.engines as Record<string, unknown>)
        : {};

    if ('vscode' in enginesObj || typeof pkg.contributes === 'object') {
      frameworks.push('VS Code Extension API');
      projectType = 'vscode-extension';
    }
    if ('react-native' in depsObj || 'expo' in depsObj || '@capacitor/core' in depsObj) {
      frameworks.push('expo' in depsObj ? 'Expo' : 'react-native' in depsObj ? 'React Native' : 'Capacitor');
      if (projectType === 'nodejs') projectType = 'mobile-app';
    }
    if ('electron' in depsObj || '@tauri-apps/api' in depsObj) {
      frameworks.push('electron' in depsObj ? 'Electron' : 'Tauri');
      if (projectType === 'nodejs') projectType = 'desktop-app';
    }
    if ('next' in depsObj) {
      frameworks.push('Next.js');
      if (projectType === 'nodejs') projectType = 'nextjs';
    }
    if ('nuxt' in depsObj) {
      frameworks.push('Nuxt');
      if (projectType === 'nodejs') projectType = 'nuxt';
    }
    if ('react' in depsObj) {
      frameworks.push('React');
      if (projectType === 'nodejs') projectType = 'react';
    }
    if ('vue' in depsObj) {
      frameworks.push('Vue');
      if (projectType === 'nodejs') projectType = 'vue';
    }
    if ('@angular/core' in depsObj) {
      frameworks.push('Angular');
      if (projectType === 'nodejs') projectType = 'angular';
    }
    if ('astro' in depsObj || 'svelte' in depsObj || 'vite' in depsObj || filesInDir.includes('index.html')) {
      if ('astro' in depsObj) frameworks.push('Astro');
      if ('svelte' in depsObj) frameworks.push('Svelte');
      if ('vite' in depsObj) frameworks.push('Vite');
      if (projectType === 'nodejs') {
        projectType = 'svelte' in depsObj ? 'svelte' : 'astro' in depsObj ? 'astro' : 'website';
      }
    }

    const hasBackendFramework =
      'express' in depsObj ||
      'fastify' in depsObj ||
      '@nestjs/core' in depsObj ||
      'koa' in depsObj ||
      'hono' in depsObj;
    if ('express' in depsObj) frameworks.push('Express');
    if ('fastify' in depsObj) frameworks.push('Fastify');
    if ('@nestjs/core' in depsObj) frameworks.push('NestJS');
    if ('hono' in depsObj) frameworks.push('Hono');
    if ('koa' in depsObj) frameworks.push('Koa');

    const hasFrontendFramework =
      'react' in depsObj ||
      'next' in depsObj ||
      'vue' in depsObj ||
      'nuxt' in depsObj ||
      'svelte' in depsObj ||
      'astro' in depsObj ||
      '@angular/core' in depsObj;

    if (hasBackendFramework && hasFrontendFramework) {
      projectType = 'fullstack';
    } else if (hasBackendFramework && projectType === 'nodejs') {
      projectType = 'express' in depsObj ? 'express' : '@nestjs/core' in depsObj ? 'nestjs' : 'nodejs';
    }

    if (pkg.bin || 'commander' in depsObj || 'yargs' in depsObj || '@oclif/core' in depsObj) {
      frameworks.push('CLI');
      if (projectType === 'nodejs') projectType = 'cli';
    }

    const languages = new Set<string>(['JavaScript']);
    if ('typescript' in depsObj || filesInDir.includes('tsconfig.json')) {
      languages.add('TypeScript');
    }

    const isMonorepo = Boolean(pkg.workspaces) || filesInDir.includes('pnpm-workspace.yaml');
    if (isMonorepo) {
      frameworks.push('Monorepo');
    }

    return {
      projectName: typeof pkg.name === 'string' ? pkg.name : undefined,
      projectType,
      languages: Array.from(languages),
      frameworks,
      dependencies,
      description: typeof pkg.description === 'string' ? pkg.description : undefined,
      detectedFiles: ['package.json'],
      confidenceBoost: 85,
      warnings,
      isMonorepo,
    };
  }
}
