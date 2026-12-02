import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BUILD_MARK, buildIdHtml } from '../vite.config';

describe('build id in the credits line', () => {
  it('links a clean commit to GitHub', () => {
    expect(buildIdHtml('b249c73')).toBe(
      '<a id="build" href="https://github.com/eduronqui/doomed/commit/b249c73" target="_blank" rel="noopener noreferrer">b249c73</a>',
    );
  });

  it('shows a dirty build as text, because it has no exact commit', () => {
    expect(buildIdHtml('b249c73-dirty')).toBe('<span id="build">b249c73-dirty</span>');
  });

  it('shows dev for the dev server', () => {
    expect(buildIdHtml(null)).toBe('<span id="build">dev</span>');
  });

  it('never puts unexpected text into the page', () => {
    expect(buildIdHtml('<script>')).toBe('<span id="build">unknown</span>');
  });

  it('has exactly one placeholder in index.html', () => {
    const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
    expect(html.split(BUILD_MARK).length - 1).toBe(1);
  });
});
