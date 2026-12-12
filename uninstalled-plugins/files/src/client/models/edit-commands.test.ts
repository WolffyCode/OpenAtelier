import { describe, expect, test, vi } from 'vitest';
import { FILE_SCENE } from './file-scene.ts';
import { TEST_HOST } from './files-testing.ts';
import { TREE_COMMANDS } from './tree-commands.ts';
import { DRAFT_KEY } from './tree-rows.ts';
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
// 假文件服务每次调用等这么久：前面那条命令占着队列
const BUSY_MS = 200;

async function typeAndCommit(tree: Tree, name: string): Promise<void> {
  await tree.model.dispatch('setEditingName', { name });
  await tree.model.dispatch('commitEditing', {});
}

describe('就地新建', () => {
  test('没对着哪一行时建在根文件夹里：名字框在最上面，建好选中它、打开它', async () => {
    const tree = await openTree();
    await openFolder(tree);
    await tree.model.dispatch('beginCreate', { isFolder: false });
    expect(tree.model.getState().rows[0]?.key).toBe(DRAFT_KEY);
    expect(tree.model.getState().pendingReveal).toBe(DRAFT_KEY);
    await typeAndCommit(tree, 'notes.md');
    const state = tree.model.getState();
    expect(writes(tree)).toEqual([['createFile', { parent: ROOT, name: 'notes.md' }]]);
    expect(state.editing).toBeNull();
    expect([...state.selection.selected]).toEqual([`${ROOT}/notes.md`]);
    expect(tree.requests[0]).toMatchObject({
      kind: FILE_SCENE,
      target: { hostId: TEST_HOST, path: `${ROOT}/notes.md`, name: 'notes.md' },
    });
  });

  test('对着文件时建在它旁边；名字里写 a/b/c.ts 中间的文件夹一起建，并且展开', async () => {
    const tree = await openTree();
    await openFolder(tree);
    await expandSrc(tree);
    await tree.model.dispatch('beginCreate', { isFolder: false, near: `${SRC}/index.ts` });
    const keys = tree.model.getState().rows.map((row) => row.key);
    expect(keys.slice(1, 4)).toEqual([SRC, DRAFT_KEY, `${SRC}/lib`]);
    await typeAndCommit(tree, 'a/b/c.ts');
    expect(writes(tree)).toEqual([
      ['mkdir', { parent: SRC, name: 'a' }],
      ['mkdir', { parent: `${SRC}/a`, name: 'b' }],
      ['createFile', { parent: `${SRC}/a/b`, name: 'c.ts' }],
    ]);
    expect(tree.model.getState().expanded).toEqual(new Set([SRC, `${SRC}/a`, `${SRC}/a/b`]));
  });

  test('第一段是已有的文件夹就建在它里面；新建文件夹不打开', async () => {
    const tree = await openTree();
    await openFolder(tree);
    await tree.model.dispatch('beginCreate', { isFolder: true });
    await typeAndCommit(tree, 'src/fresh');
    expect(writes(tree)).toEqual([['mkdir', { parent: SRC, name: 'fresh' }]]);
    expect(tree.requests).toEqual([]);
  });

  test('重名时不建，名字框留着、标出为什么；Esc 收起名字框', async () => {
    const tree = await openTree();
    await openFolder(tree);
    await tree.model.dispatch('beginCreate', { isFolder: false });
    await typeAndCommit(tree, 'README.md');
    expect(writes(tree)).toEqual([]);
    expect(tree.model.getState().editing).toMatchObject({ problem: 'taken' });
    await tree.model.dispatch('cancelEditing', {});
    expect(tree.model.getState().editing).toBeNull();
    expect(tree.model.getState().rows[0]?.key).not.toBe(DRAFT_KEY);
  });

  test('点了别处时名字空着、重名就不建了，名字框收起', async () => {
    const tree = await openTree();
    await openFolder(tree);
    await tree.model.dispatch('beginCreate', { isFolder: false });
    await tree.model.dispatch('commitEditing', { isLeaving: true });
    expect(tree.model.getState().editing).toBeNull();
    await tree.model.dispatch('beginCreate', { isFolder: false });
    await tree.model.dispatch('setEditingName', { name: 'src' });
    await tree.model.dispatch('commitEditing', { isLeaving: true });
    expect(tree.model.getState().editing).toBeNull();
    expect(writes(tree)).toEqual([]);
  });

  test('后台没建成：名字框留着，顶上说为什么', async () => {
    const tree = await openTree();
    await openFolder(tree);
    tree.files.fake.failWith('createFile', 'PERMISSION_DENIED');
    await tree.model.dispatch('beginCreate', { isFolder: false });
    await typeAndCommit(tree, 'locked.md');
    const state = tree.model.getState();
    expect(state.editing).toMatchObject({ problem: 'failed' });
    expect(state.notice).toEqual({ kind: 'failed', action: 'create', failure: 'permission' });
  });

  test('搜着时不新建', async () => {
    const tree = await openTree();
    await openFolder(tree);
    await tree.model.dispatch('openSearch', {});
    await tree.model.dispatch('beginCreate', { isFolder: false });
    expect(tree.model.getState().editing).toBeNull();
  });
});

describe('改名', () => {
  test('↩ 对着键盘停着的那一行；改了就挪过去、选中新名字，没改就收起不动盘', async () => {
    const tree = await openTree();
    await openFolder(tree);
    await select(tree, README);
    await tree.model.dispatch('beginRename', {});
    expect(tree.model.getState().editing).toMatchObject({ kind: 'rename', name: 'README.md' });
    await typeAndCommit(tree, 'README.md');
    expect(writes(tree)).toEqual([]);
    await tree.model.dispatch('beginRename', { path: README });
    await typeAndCommit(tree, 'GUIDE.md');
    expect(writes(tree)).toEqual([['move', { source: README, parent: ROOT, name: 'GUIDE.md' }]]);
    expect([...tree.model.getState().selection.selected]).toEqual([`${ROOT}/GUIDE.md`]);
  });

  test('跟同一个文件夹里别的项重名时不改', async () => {
    const tree = await openTree();
    await openFolder(tree);
    await tree.model.dispatch('beginRename', { path: README });
    await typeAndCommit(tree, 'docs');
    expect(writes(tree)).toEqual([]);
    expect(tree.model.getState().editing).toMatchObject({ problem: 'taken' });
  });
});

describe('移到废纸篓、在访达中显示', () => {
  test('移到废纸篓对着整个选中，按行的顺序', async () => {
    const tree = await openTree();
    await openFolder(tree);
    await select(tree, README);
    await select(tree, `${ROOT}/docs`, true);
    await tree.model.dispatch('trashSelected', {});
    expect(tree.files.fake.trashed).toEqual([`${ROOT}/docs`, README]);
  });

  test('移到废纸篓没成时顶上说为什么，「知道了」关掉', async () => {
    const tree = await openTree();
    await openFolder(tree);
    tree.files.fake.failWith('trash', 'PERMISSION_DENIED');
    await select(tree, README);
    await tree.model.dispatch('trashSelected', {});
    expect(tree.model.getState().notice).toEqual({
      kind: 'failed',
      action: 'trash',
      failure: 'permission',
    });
    await tree.model.dispatch('dismissNotice', {});
    expect(tree.model.getState().notice).toBeNull();
  });

  test('在访达中显示没给路径时对着键盘停着的那一行', async () => {
    const tree = await openTree();
    await openFolder(tree);
    await select(tree, README);
    await tree.model.dispatch('revealInFileManager', {});
    await tree.model.dispatch('revealInFileManager', { path: `${ROOT}/docs` });
    expect(tree.files.fake.revealed).toEqual([README, `${ROOT}/docs`]);
  });
});

describe('拷贝路径（需求 0115）', () => {
  test('选中几项就一行一个、按行的顺序写进系统剪贴板；相对路径去掉打开的文件夹那一截', async () => {
    const tree = await openTree();
    await openFolder(tree);
    await select(tree, README);
    await select(tree, `${ROOT}/docs`, true);
    await tree.model.dispatch('copyPaths', { form: 'absolute' });
    await tree.model.dispatch('copyPaths', { form: 'relative' });
    expect(tree.clipboard.writes).toEqual([`${ROOT}/docs\n${README}`, 'docs\nREADME.md']);
    expect(tree.model.getState().notice).toBeNull();
  });

  test('队列忙时右键一个没选中的行再拷：拷的是这一行，不是还没换掉的选中（需求 0165）', async () => {
    const tree = await openTree();
    await openFolder(tree);
    await select(tree, README);
    // 前面占着队列：移进废纸篓要等一会儿；右键没选中的 docs 时视图先排一条选中它
    tree.files.fake.setDelay(BUSY_MS);
    const trashing = tree.model.dispatch('trashSelected', {});
    const selecting = tree.model.dispatch('clickRow', {
      path: DOCS,
      isToggle: false,
      isRange: false,
    });
    await tree.model.dispatch('copyPaths', { form: 'absolute', path: DOCS });
    await tree.model.dispatch('copyPaths', { form: 'relative', path: DOCS });
    expect(tree.clipboard.writes).toEqual([DOCS, 'docs']);
    await Promise.all([trashing, selecting]);
  });

  test('右键的行在选中里：拷整个选中', async () => {
    const tree = await openTree();
    await openFolder(tree);
    await select(tree, README);
    await select(tree, DOCS, true);
    await tree.model.dispatch('copyPaths', { form: 'absolute', path: README });
    expect(tree.clipboard.writes).toEqual([`${DOCS}\n${README}`]);
  });

  test('没选中时不写', async () => {
    const tree = await openTree();
    await openFolder(tree);
    await tree.model.dispatch('copyPaths', { form: 'absolute' });
    expect(tree.clipboard.writes).toEqual([]);
  });

  test.each(['UNAVAILABLE', 'PERMISSION_DENIED', 'INTERNAL'] as const)(
    '写不进去（%s）时顶上按失败码说一声；再拷成功了提示消失',
    async (code) => {
      const tree = await openTree();
      await openFolder(tree);
      await select(tree, README);
      tree.clipboard.failNext(code);
      await tree.model.dispatch('copyPaths', { form: 'absolute' });
      expect(tree.model.getState().notice).toEqual({ kind: 'copyFailed', failure: code });
      await tree.model.dispatch('copyPaths', { form: 'absolute' });
      expect(tree.clipboard.writes).toEqual([README, README]);
      expect(tree.model.getState().notice).toBeNull();
    },
  );

  test('拷成功不清掉别的事没成的提示', async () => {
    const tree = await openTree();
    await openFolder(tree);
    tree.files.fake.failWith('trash', 'PERMISSION_DENIED');
    await select(tree, README);
    await tree.model.dispatch('trashSelected', {});
    await tree.model.dispatch('copyPaths', { form: 'absolute' });
    expect(tree.model.getState().notice).toMatchObject({ kind: 'failed', action: 'trash' });
  });

  test('不是平台失败的错误照常抛出', async () => {
    const tree = await openTree();
    await openFolder(tree);
    await select(tree, README);
    vi.spyOn(tree.clipboard.clipboard, 'writeText').mockRejectedValueOnce(new TypeError('坏了'));
    await expect(tree.model.dispatch('copyPaths', { form: 'absolute' })).rejects.toThrow('坏了');
  });

  test('风险是 read：只改系统剪贴板、不改应用里的东西，只读窗口里也能拷', () => {
    expect(TREE_COMMANDS.copyPaths.risk).toBe('read');
  });
});
