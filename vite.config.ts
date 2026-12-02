import { execFileSync } from 'node:child_process';
import { defineConfig, type Plugin } from 'vitest/config';

export const BUILD_MARK = '<!--build-->';
const COMMIT_URL = 'https://github.com/eduronqui/doomed/commit/';
const BUILD_ID = /^[0-9a-f]{7,40}(-dirty)?$/;

function git(...args: string[]): string {
  return execFileSync('git', args, { encoding: 'utf8' }).trim();
}

/** The short commit SHA, with -dirty for uncommitted changes. It matches the deploy tag of `npm run deploy` and Workers Builds. */
function readBuildId(): string {
  const sha = git('rev-parse', '--short', 'HEAD');
  return git('status', '--porcelain') === '' ? sha : `${sha}-dirty`;
}

/** Only a clean commit links to GitHub; a dirty or unknown build has no exact commit to show. */
export function buildIdHtml(id: string | null): string {
  if (id === null) return '<span id="build">dev</span>';
  if (!BUILD_ID.test(id)) return '<span id="build">unknown</span>';
  if (id.endsWith('-dirty')) return `<span id="build">${id}</span>`;
  return `<a id="build" href="${COMMIT_URL}${id}" target="_blank" rel="noopener noreferrer">${id}</a>`;
}

const buildId: Plugin = {
  name: 'build-id',
  transformIndexHtml: (html, ctx) => html.replace(BUILD_MARK, buildIdHtml(ctx.server ? null : readBuildId())),
};

const DEV_ASSETS: [string, string][] = [
  ['href="/favicon.png"', 'href="/favicon-dev.png"'],
  ['href="/apple-touch-icon.png"', 'href="/apple-touch-icon-dev.png"'],
  ['href="/manifest.webmanifest"', 'href="/manifest-dev.webmanifest"'],
];

const devAssets: Plugin = {
  name: 'dev-assets',
  apply: 'serve',
  transformIndexHtml: (html) => DEV_ASSETS.reduce((out, [prod, dev]) => out.replace(prod, dev), html),
};

export default defineConfig({
  plugins: [devAssets, buildId],
  server: {
    proxy: {
      '/signal': { target: 'http://localhost:8787', ws: true },
      '/api': { target: 'http://localhost:8787' },
    },
    headers: {
      'X-Content-Type-Options': 'nosniff',
    },
  },
  build: {
    target: 'es2023',
    chunkSizeWarningLimit: 2000,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [{ name: 'phaser', test: /node_modules[\\/]phaser[\\/]/ }],
        },
      },
    },
  },
  test: {
    include: ['tests/**/*.test.{ts,mjs}'],
    environment: 'node',
  },
});
