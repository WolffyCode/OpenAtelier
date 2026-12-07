import { describe, expect, test } from 'vitest';
import { selectedRelativePaths } from './tree-state.ts';
import { expandSrc, openFolder, openTree, ROOT, select, SRC } from './tree-testing.ts';

describe('拷贝相对路径', () => {
  test('选中的项相对打开的文件夹的路径，按行的顺序', async () => {
    const tree = await openTree();
    await openFolder(tree);
    await expandSrc(tree);
    await select(tree, `${ROOT}/README.md`);
    await select(tree, `${SRC}/index.ts`, true);
    expect(selectedRelativePaths(tree.model.getState())).toEqual(['src/index.ts', 'README.md']);
  });
});
