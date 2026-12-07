import type { FsFoundItem } from '@openatelier/sdk';
import { describe, expect, test, vi } from 'vitest';
import { activeTreesOf } from './active-trees.ts';
import { recentFilesOf, withOpenedFile } from './recent-files.ts';
import { openFolder, openTree, ROOT, SRC } from './tree-testing.ts';

const INDEX = `${SRC}/index.ts`;
const INDEX_FOUND: FsFoundItem = {
  path: INDEX,
  kind: 'file',
  segments: [
    { label: 'src', path: SRC },
    { label: 'index.ts', path: INDEX },
  ],
  hits: [],
};

describe('⌘P 搜哪张目录树卡', () => {
  test('打开了文件夹（读到名字）的卡登记上；得到焦点的那张排最前；关了撤掉', async () => {
    const first = await openTree();
    const second = await openTree();
    await openFolder(first);
    await openFolder(second);
    await vi.waitFor(() => expect(activeTreesOf().current()?.folder.name).toBe('app'));
    await first.model.dispatch('noteFocused', {});
    const current = activeTreesOf().current();
    await second.model.dispatch('noteFocused', {});
    expect(activeTreesOf().current()).not.toBe(current);
    await second.model.dispose();
    expect(activeTreesOf().current()).toBe(current);
  });

  test('替 ⌘P 打开：由这张卡发打开请求，在树里展开上级、选中、滚到眼前，记进最近打开的文件', async () => {
    const tree = await openTree();
    await openFolder(tree);
    await tree.model.dispatch('noteFocused', {});
    await activeTreesOf().current()?.open(INDEX_FOUND, 'new-card');
    expect(tree.requests.at(-1)).toMatchObject({
      target: { path: INDEX, name: 'index.ts' },
      placement: 'new-card',
    });
    expect(recentFilesOf().of(ROOT)[0]?.path).toBe(INDEX);
    const state = tree.model.getState();
    expect(state.expanded.has(SRC)).toBe(true);
    expect([...state.selection.selected]).toEqual([INDEX]);
    expect(state.pendingReveal).toBe(INDEX);
  });
});

describe('最近打开的文件', () => {
  test('在树里打开文件就记下，带着它从文件夹下面第一层起的每一段', async () => {
    const tree = await openTree();
    await openFolder(tree);
    await tree.model.dispatch('setExpanded', { path: SRC, isExpanded: true });
    await vi.waitFor(() =>
      expect(tree.model.getState().rows.some((row) => row.key === INDEX)).toBe(true),
    );
    await tree.model.dispatch('openRow', { path: INDEX, placement: 'rule' });
    expect(recentFilesOf().of(ROOT)[0]).toEqual(INDEX_FOUND);
  });

  test('新的在前、同一个文件只留一条、最多 20 条', () => {
    const many = Array.from({ length: 25 }, (_unused, index) => ({
      ...INDEX_FOUND,
      path: `${ROOT}/f${String(index)}.ts`,
    }));
    const files = many.reduce<FsFoundItem[]>((list, file) => withOpenedFile(list, file), []);
    expect(files).toHaveLength(20);
    expect(files[0]?.path).toBe(`${ROOT}/f24.ts`);
    expect(withOpenedFile(files, many[24] ?? INDEX_FOUND)).toHaveLength(20);
  });
});
