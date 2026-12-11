import { describe, expect, test, vi } from 'vitest';
import {
  expandSrc,
  openFolder,
  openTree,
  ROOT,
  select,
  SRC,
  writes,
  type Tree,
} from './tree-testing.ts';

const README = `${ROOT}/README.md`;
const DOCS = `${ROOT}/docs`;
const COPY_WORD = '副本';

async function settled(tree: Tree): Promise<void> {
  await vi.waitFor(() => expect(tree.model.getState().transfer).toBeNull());
}

async function pasteNear(tree: Tree, near: string, shouldMove = false): Promise<void> {
  await tree.model.dispatch('paste', { shouldMove, copyWord: COPY_WORD, near });
}

async function copyReadmeInto(tree: Tree, folder: string): Promise<void> {
  await select(tree, README);
  await tree.model.dispatch('copySelected', {});
  await pasteNear(tree, folder);
}

describe('拷贝、剪切、粘贴', () => {
  test('拷贝贴到别的文件夹：照原名拷一份，那个文件夹展开、选中拷出来的；剪贴板还留着', async () => {
    const tree = await openTree();
    await openFolder(tree);
    await copyReadmeInto(tree, DOCS);
    await settled(tree);
    const state = tree.model.getState();
    expect(writes(tree)).toEqual([
      ['copy', { source: README, parent: DOCS, name: 'README.md', onConflict: 'fail' }],
    ]);
    expect(state.expanded.has(DOCS)).toBe(true);
    expect([...state.selection.selected]).toEqual([`${DOCS}/README.md`]);
    expect(state.clipboard?.mode).toBe('copy');
  });

  test('拷贝贴回原来的文件夹叫「名字 副本」，不用问', async () => {
    const tree = await openTree();
    await openFolder(tree);
    await copyReadmeInto(tree, README);
    await settled(tree);
    expect(writes(tree)).toEqual([
      ['copy', { source: README, parent: ROOT, name: 'README 副本.md', onConflict: 'keepBoth' }],
    ]);
  });

  test('剪切的挪过去，贴完清掉剪贴板；Esc 不剪切了', async () => {
    const tree = await openTree();
    await openFolder(tree);
    await select(tree, README);
    await tree.model.dispatch('cutSelected', {});
    await tree.model.dispatch('clearCut', {});
    expect(tree.model.getState().clipboard).toBeNull();
    await tree.model.dispatch('cutSelected', {});
    await pasteNear(tree, DOCS);
    await settled(tree);
    expect(writes(tree)).toEqual([
      ['move', { source: README, parent: DOCS, name: 'README.md', onConflict: 'fail' }],
    ]);
    expect(tree.model.getState().clipboard).toBeNull();
  });

  test('重名时停在那一项上问；保留两者接着做，替换的那一批不能撤销，停止就到此为止', async () => {
    const tree = await openTree();
    await openFolder(tree);
    await copyReadmeInto(tree, DOCS);
    await settled(tree);
    await pasteNear(tree, DOCS);
    await vi.waitFor(() => expect(tree.model.getState().transfer?.conflict).toBe('README.md'));
    await tree.model.dispatch('resolveConflict', { choice: 'keepBoth' });
    await settled(tree);
    expect(writes(tree).at(-1)).toEqual([
      'copy',
      { source: README, parent: DOCS, name: 'README.md', onConflict: 'keepBoth' },
    ]);
    await pasteNear(tree, DOCS);
    await vi.waitFor(() => expect(tree.model.getState().transfer?.conflict).toBe('README.md'));
    await tree.model.dispatch('resolveConflict', { choice: 'replace' });
    await settled(tree);
    expect(tree.model.getState().undoStack).toEqual([{ kind: 'irreversible', reason: 'replace' }]);
    const callCount = writes(tree).length;
    await pasteNear(tree, DOCS);
    await vi.waitFor(() => expect(tree.model.getState().transfer?.conflict).toBe('README.md'));
    await tree.model.dispatch('resolveConflict', { choice: 'stop' });
    expect(tree.model.getState().transfer).toBeNull();
    // 只有撞上重名的那一次，停止以后不再拷
    expect(writes(tree)).toHaveLength(callCount + 1);
  });

  test('后台没做成：停下，顶上说为什么', async () => {
    const tree = await openTree();
    await openFolder(tree);
    tree.files.fake.failWith('copy', 'PERMISSION_DENIED');
    await copyReadmeInto(tree, DOCS);
    await settled(tree);
    expect(tree.model.getState().notice).toEqual({
      kind: 'failed',
      action: 'copyItems',
      failure: 'permission',
    });
  });
});

describe('拖动', () => {
  test('拖到文件夹上是挪，按住 ⌥ 是拷；不能拖进自己里面', async () => {
    const tree = await openTree();
    await openFolder(tree);
    await expandSrc(tree);
    const drop = (paths: string[], target: string, isCopy: boolean) =>
      tree.model.dispatch('dropItems', { paths, target, isCopy, copyWord: COPY_WORD });
    await drop([SRC], `${SRC}/lib`, false);
    await drop([`${SRC}/index.ts`], SRC, false);
    expect(writes(tree)).toEqual([]);
    await drop([`${SRC}/index.ts`], DOCS, false);
    await settled(tree);
    await drop([README], DOCS, true);
    await settled(tree);
    expect(writes(tree)).toEqual([
      ['move', { source: `${SRC}/index.ts`, parent: DOCS, name: 'index.ts', onConflict: 'fail' }],
      ['copy', { source: README, parent: DOCS, name: 'README.md', onConflict: 'fail' }],
    ]);
  });
});

describe('撤销', () => {
  test('倒着撤：拷出来的移到废纸篓，挪过去的挪回原处并选中', async () => {
    const tree = await openTree();
    await openFolder(tree);
    await copyReadmeInto(tree, DOCS);
    await settled(tree);
    await tree.model.dispatch('dropItems', {
      paths: [`${ROOT}/z-last.txt`],
      target: DOCS,
      isCopy: false,
      copyWord: COPY_WORD,
    });
    await settled(tree);
    await tree.model.dispatch('undo', {});
    await vi.waitFor(() =>
      expect(writes(tree).at(-1)).toEqual([
        'move',
        { source: `${DOCS}/z-last.txt`, parent: ROOT, name: 'z-last.txt' },
      ]),
    );
    await vi.waitFor(() =>
      expect([...tree.model.getState().selection.selected]).toEqual([`${ROOT}/z-last.txt`]),
    );
    await tree.model.dispatch('undo', {});
    await vi.waitFor(() => expect(tree.files.fake.trashed).toEqual([`${DOCS}/README.md`]));
    expect(tree.model.getState().undoStack).toEqual([]);
  });

  test('移到废纸篓以后按 ⌘Z 只说一声，不撤更早的', async () => {
    const tree = await openTree();
    await openFolder(tree);
    await copyReadmeInto(tree, DOCS);
    await settled(tree);
    await select(tree, `${ROOT}/z-last.txt`);
    await tree.model.dispatch('trashSelected', {});
    await tree.model.dispatch('undo', {});
    expect(tree.model.getState().notice).toEqual({ kind: 'irreversible', reason: 'trash' });
    expect(tree.files.fake.trashed).toEqual([`${ROOT}/z-last.txt`]);
  });

  test('撤销没做成：顶上说为什么', async () => {
    const tree = await openTree();
    await openFolder(tree);
    await copyReadmeInto(tree, DOCS);
    await settled(tree);
    tree.files.fake.failWith('trash', 'PERMISSION_DENIED');
    await tree.model.dispatch('undo', {});
    await vi.waitFor(() =>
      expect(tree.model.getState().notice).toEqual({
        kind: 'failed',
        action: 'undo',
        failure: 'permission',
      }),
    );
  });
});
