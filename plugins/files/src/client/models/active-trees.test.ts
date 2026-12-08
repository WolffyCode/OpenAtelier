import type { FsFoundItem } from '@openatelier/sdk';
import { describe, expect, test, vi } from 'vitest';
import { activeTreesOf } from './active-trees.ts';
import { recentFilesState } from '../../shared/index.ts';
import { recentFilesIn } from './recent-files.ts';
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
    expect(recentFilesIn(tree.state.get(recentFilesState), ROOT)[0]?.path).toBe(INDEX);
    const state = tree.model.getState();
    expect(state.expanded.has(SRC)).toBe(true);
    expect([...state.selection.selected]).toEqual([INDEX]);
    expect(state.pendingReveal).toBe(INDEX);
  });
});
