import { createTestModel } from '@openatelier/testkit';
import type { FsFoundItem, OverlayService } from '@openatelier/sdk';
import { describe, expect, test, vi } from 'vitest';
import { createWatchableFiles, TEST_HOME, TEST_HOST } from './files-testing.ts';
import { quickOpenModel, rankedItems } from './quick-open.ts';

const ROOT = `${TEST_HOME}/app`;
const FOLDER = { hostId: TEST_HOST, path: ROOT, name: 'app' };

function found(relative: string): FsFoundItem {
  const labels = relative.split('/');
  const segments = labels.map((label, index) => ({
    label,
    path: `${ROOT}/${labels.slice(0, index + 1).join('/')}`,
  }));
  return { path: `${ROOT}/${relative}`, kind: 'file', segments, hits: [] };
}

function recordOverlays() {
  const resolved: unknown[] = [];
  const overlays: OverlayService = {
    register: () => () => Promise.resolve(),
    open: () => Promise.resolve(null),
    resolve: (result) => {
      resolved.push(result);
    },
    cancel: () => undefined,
  };
  return { overlays, resolved };
}

async function openQuick(recentFiles: FsFoundItem[] = [], folder: typeof FOLDER | null = FOLDER) {
  const files = createWatchableFiles({
    [`${ROOT}/src/index.ts`]: 'file',
    [`${ROOT}/src/lib/indexer.ts`]: 'file',
    [`${ROOT}/README.md`]: 'file',
  });
  const recorded = recordOverlays();
  const model = await createTestModel(
    quickOpenModel,
    { folder, recentFiles },
    { fs: files.proxy, overlays: recorded.overlays },
  );
  return { model, files, resolved: recorded.resolved };
}

describe('⌘P 的结果怎么排', () => {
  test('最近打开过的排最前（照最近打开的先后），别的照 host 给的好坏', () => {
    const items = rankedItems(
      [found('a.ts'), found('b.ts'), found('c.ts')],
      [found('c.ts'), found('x.ts'), found('b.ts')],
    );
    expect(items.map((item) => [item.segments.at(-1)?.label, item.isRecent])).toEqual([
      ['c.ts', true],
      ['b.ts', true],
      ['a.ts', false],
    ]);
  });
});

describe('⌘P', () => {
  test('空着时列最近打开的文件；打字就在文件夹里只找文件', async () => {
    const quick = await openQuick([found('README.md')]);
    expect(quick.model.getState().items.map((item) => item.path)).toEqual([`${ROOT}/README.md`]);
    await quick.model.dispatch('setQuery', { query: 'index' });
    await vi.waitFor(() => expect(quick.model.getState().phase).toBe('ready'));
    const names = quick.model.getState().items.map((item) => item.segments.at(-1)?.label);
    expect(names).toContain('index.ts');
    expect(names).not.toContain('lib');
    const call = quick.files.fake.calls.find((each) => each.method === 'findFiles');
    expect(call?.input).toMatchObject({ root: ROOT, query: 'index', kinds: ['file'] });
  });

  test('↑↓ 挪亮着的那一项，到头了从另一头接着；↩ 交回它和怎么打开', async () => {
    const quick = await openQuick([found('README.md'), found('src/index.ts')]);
    await quick.model.dispatch('moveHot', { offset: -1 });
    expect(quick.model.getState().hot).toBe(1);
    await quick.model.dispatch('moveHot', { offset: 1 });
    expect(quick.model.getState().hot).toBe(0);
    await quick.model.dispatch('choose', { placement: 'new-card', index: 1 });
    expect(quick.resolved).toEqual([{ item: found('src/index.ts'), placement: 'new-card' }]);
  });

  test('新打的字盖过还没回来的那一次；清空了回到最近打开的', async () => {
    const quick = await openQuick([found('README.md')]);
    quick.files.fake.setDelay(20);
    await quick.model.dispatch('setQuery', { query: 'read' });
    await quick.model.dispatch('setQuery', { query: 'indexer' });
    await vi.waitFor(() => expect(quick.model.getState().phase).toBe('ready'));
    expect(quick.model.getState().items.map((item) => item.segments.at(-1)?.label)).toEqual([
      'indexer.ts',
    ]);
    await quick.model.dispatch('setQuery', { query: '' });
    expect(quick.model.getState()).toMatchObject({ phase: 'idle', query: '' });
    expect(quick.model.getState().items).toHaveLength(1);
  });

  test('一张目录树卡都没打开文件夹时不找', async () => {
    const quick = await openQuick([], null);
    await quick.model.dispatch('setQuery', { query: 'index' });
    expect(quick.model.getState().phase).toBe('idle');
    expect(quick.files.fake.calls.some((each) => each.method === 'findFiles')).toBe(false);
  });
});
