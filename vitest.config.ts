import { defineConfig } from 'vitest/config';
import * as path from 'node:path';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    testTimeout: 15000,
  },
  resolve: {
    alias: {
      '@dev2linkedin/shared-types': path.resolve(__dirname, 'packages/shared-types/src/index.ts'),
      '@dev2linkedin/validation': path.resolve(__dirname, 'packages/validation/src/index.ts'),
      '@dev2linkedin/configuration': path.resolve(__dirname, 'packages/configuration/src/index.ts'),
      '@dev2linkedin/project-detection': path.resolve(__dirname, 'packages/project-detection/src/index.ts'),
      '@dev2linkedin/completion-engine': path.resolve(__dirname, 'packages/completion-engine/src/index.ts'),
      '@dev2linkedin/security-scanner': path.resolve(__dirname, 'packages/security-scanner/src/index.ts'),
      '@dev2linkedin/ai-analysis': path.resolve(__dirname, 'packages/ai-analysis/src/index.ts'),
      '@dev2linkedin/content-generator': path.resolve(__dirname, 'packages/content-generator/src/index.ts'),
      '@dev2linkedin/github-integration': path.resolve(__dirname, 'packages/github-integration/src/index.ts'),
      '@dev2linkedin/linkedin-auth': path.resolve(__dirname, 'packages/linkedin-auth/src/index.ts'),
      '@dev2linkedin/linkedin-publishing': path.resolve(__dirname, 'packages/linkedin-publishing/src/index.ts'),
      '@dev2linkedin/approval-orchestrator': path.resolve(__dirname, 'packages/approval-orchestrator/src/index.ts'),
    },
  },
});
