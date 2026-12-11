import { describe, expect, test } from 'vitest';
import { relativeToFolder } from './tree-state.ts';
import { openFolder, openTree, ROOT, SRC } from './tree-testing.ts';

describe('拷贝相对路径', () => {
  test('一项相对打开的文件夹的路径：去掉打开的文件夹那一截和后面的分隔符', async () => {
    const tree = await openTree();
    await openFolder(tree);
    const state = tree.model.getState();
    expect(relativeToFolder(state, `${SRC}/index.ts`)).toBe('src/index.ts');
    expect(relativeToFolder(state, `${ROOT}/README.md`)).toBe('README.md');
  });
});
