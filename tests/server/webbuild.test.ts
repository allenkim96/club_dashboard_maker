import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { needsWebBuild, prepareWeb } from '../../src/server/webBuild';

// 시험은 vite를 돌리지 않고 진짜 도구를 켜지 않는다. 임시 폴더에 저장소 꼴만 만들고 고친 시각(mtime)을 정한다.
const roots: string[] = [];
afterEach(async () => {
  while (roots.length) await fs.rm(roots.pop()!, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

const T0 = new Date('2026-12-01T00:00:00Z');
const at = (seconds: number) => new Date(T0.getTime() + seconds * 1000);

const SOURCES = [
  'index.html', 'package.json', 'vite.config.ts',
  'src/web/App.tsx', 'src/web/fonts/sub/font.css', 'src/render/StoryView.tsx', 'src/core/types.ts',
  'src/server/app.ts', 'src/mcp/guide.ts', 'tests/web/editor.test.tsx', 'README.md',
];

/** 모든 재료는 T0, 빌드(dist/web/index.html)는 T0 + 100초인 저장소. */
async function repo(opts: { built?: boolean } = {}): Promise<{ root: string; touch(rel: string, seconds: number): Promise<void> }> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), '화면 빌드 '));
  roots.push(root);
  const touch = async (rel: string, seconds: number) => {
    const file = path.join(root, rel);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, rel, { flag: 'a' });
    await fs.utimes(file, at(seconds), at(seconds));
  };
  for (const rel of SOURCES) await touch(rel, 0);
  if (opts.built !== false) await touch('dist/web/index.html', 100);
  return { root, touch };
}

it('builds when there is no built screen', async () => {
  const { root } = await repo({ built: false });
  expect(needsWebBuild(root)).toBe(true);
});

it('does not build when the screen is newer than every source', async () => {
  const { root } = await repo();
  expect(needsWebBuild(root)).toBe(false);
});

it('builds when a screen source is newer than the build', async () => {
  for (const rel of ['src/web/App.tsx', 'src/web/fonts/sub/font.css', 'src/render/StoryView.tsx', 'src/core/types.ts', 'src/core/new.ts', 'index.html', 'package.json', 'vite.config.ts', 'vite.config.mjs']) {
    const { root, touch } = await repo();
    await touch(rel, 200);
    expect(needsWebBuild(root), rel).toBe(true);
  }
});

it('ignores files the screen is not built from', async () => {
  for (const rel of ['src/server/app.ts', 'src/mcp/guide.ts', 'tests/web/editor.test.tsx', 'README.md', 'dist/web/assets/index.js']) {
    const { root, touch } = await repo();
    await touch(rel, 200);
    expect(needsWebBuild(root), rel).toBe(false);
  }
});

it('never builds under a running tool', async () => {
  const build = vi.fn(() => 0);
  const stale = vi.fn(() => true);
  expect(await prepareWeb('/repo', { running: async () => true, stale, build })).toBe(true);
  expect(build).not.toHaveBeenCalled();
});

it('builds only a stale screen and reports a failed build', async () => {
  const fresh = vi.fn(() => 0);
  expect(await prepareWeb('/repo', { running: async () => false, stale: () => false, build: fresh })).toBe(true);
  expect(fresh).not.toHaveBeenCalled();

  const ok = vi.fn(() => 0);
  expect(await prepareWeb('/repo', { running: async () => false, stale: () => true, build: ok })).toBe(true);
  expect(ok).toHaveBeenCalledWith('/repo');

  for (const status of [1, null]) {
    expect(await prepareWeb('/repo', { running: async () => false, stale: () => true, build: () => status }), String(status)).toBe(false);
  }
});
