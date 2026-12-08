import * as esbuild from 'esbuild';
import * as fs from 'node:fs';
import * as path from 'node:path';

const isWatch = process.argv.includes('--watch');

const webviewDist = path.resolve(import.meta.dirname, '../webview/dist');
const extensionWebviewDist = path.resolve(import.meta.dirname, 'dist/webview');

function copyWebviewAssets() {
  if (!fs.existsSync(webviewDist)) {
    return;
  }
  fs.mkdirSync(extensionWebviewDist, { recursive: true });
  for (const file of fs.readdirSync(webviewDist)) {
    fs.copyFileSync(path.join(webviewDist, file), path.join(extensionWebviewDist, file));
  }
}

const buildOptions = {
  entryPoints: ['src/extension.ts'],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node20',
  outfile: 'dist/extension.js',
  external: ['vscode'],
  sourcemap: true,
  logLevel: 'info',
  plugins: [
    {
      name: 'copy-webview-assets',
      setup(build) {
        build.onEnd(() => {
          copyWebviewAssets();
        });
      },
    },
  ],
};

if (isWatch) {
  const ctx = await esbuild.context(buildOptions);
  await ctx.watch();
} else {
  await esbuild.build(buildOptions);
}
