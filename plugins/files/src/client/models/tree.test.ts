import { createRecordingOpen, createTestModel, type FakeEntrySpec } from '@openatelier/testkit';
import type { FilePicker, PickOptions } from '@openatelier/sdk';
import { describe, expect, test, vi } from 'vitest';
import { FILE_SCENE } from './file-scene.ts';
import { createFakeHosts, createWatchableFiles, TEST_HOME, TEST_HOST } from './files-testing.ts';
import { fileTreeModel } from './tree.ts';
import type { FileTreeState } from './tree-state.ts';

const ROOT = `${TEST_HOME}/app`;
const SRC = `${ROOT}/src`;
const ENTRIES: Readonly<Record<string, FakeEntrySpec>> = {
  [`${ROOT}/README.md`]: 'file',
  [`${ROOT}/.git/HEAD`]: 'file',
  [`${ROOT}/docs/guide.md`]: 'file',
  [`${SRC}/lib/a.ts`]: 'file',
  [`${SRC}/index.ts`]: 'file',
  [`${ROOT}/z-last.txt`]: 'file',
};

function names(state: FileTreeState): string[] {
  return state.rows.map((row) => row.key.slice(ROOT.length + 1));
}

async function openTree(
  options: { readonly isOnline?: boolean; readonly picked?: string | null } = {},
) {
  const files = createWatchableFiles(ENTRIES);
  const hosts = createFakeHosts(options.isOnline ?? true);
  const recording = createRecordingOpen();
  const picks: PickOptions[] = [];
  const filePicker: FilePicker = {
    pick: (pickOptions) => {
      picks.push(pickOptions);
      const path = options.picked ?? null;
      return Promise.resolve(path === null ? null : { hostId: TEST_HOST, paths: [path] });
    },
  };
  const model = await createTestModel(
    fileTreeModel,
    {},
    { fs: files.proxy, hosts: hosts.hosts, open: recording.open, filePicker },
  );
  return { model, files, hosts, requests: recording.requests, picks };
}

type Tree = Awaited<ReturnType<typeof openTree>>;

async function openFolder(tree: Tree): Promise<void> {
  await tree.model.dispatch('openFolder', { path: ROOT });
  await vi.waitFor(() => expect(tree.model.getState().rows.length).toBeGreaterThan(0));
}

async function expandSrc(tree: Tree): Promise<void> {
  await tree.model.dispatch('setExpanded', { path: SRC, isExpanded: true });
  await vi.waitFor(() => expect(names(tree.model.getState())).toContain('src/index.ts'));
}

describe('打开文件夹', () => {
  test('给了路径就打开它：文件夹在前，.git 不显示，名字由 host 给', async () => {
    const tree = await openTree();
    await openFolder(tree);
    const state = tree.model.getState();
    expect(names(state)).toEqual(['docs', 'src', 'README.md', 'z-last.txt']);
    expect(state.folder).toEqual({ hostId: TEST_HOST, path: ROOT, name: 'app' });
    expect(tree.files.watched()).toEqual([ROOT]);
  });

  test('没给路径就弹选择器在本机选；取消什么都不变，选了就打开', async () => {
    const cancelled = await openTree({ picked: null });
    await cancelled.model.dispatch('openFolder', {});
    expect(cancelled.picks[0]).toMatchObject({ hostId: TEST_HOST, mode: 'directory' });
    expect(cancelled.model.getState().folder).toBeNull();
    const picked = await openTree({ picked: ROOT });
    await picked.model.dispatch('openFolder', {});
    await vi.waitFor(() => expect(names(picked.model.getState())).toContain('README.md'));
  });

  test('host 还没连上时先不读，连上了再读，不先报「连不上」', async () => {
    const tree = await openTree({ isOnline: false });
    await tree.model.dispatch('openFolder', { path: ROOT });
    await Promise.resolve();
    expect(tree.model.getState().listings.get(ROOT)).toBeUndefined();
    tree.hosts.setOnline(true);
    await vi.waitFor(() => expect(names(tree.model.getState())).toContain('README.md'));
  });

  test('读失败时记下原因；连不上导致的失败等连上后自己重读', async () => {
    const tree = await openTree();
    tree.files.fake.failWith('list', 'UNAVAILABLE');
    await tree.model.dispatch('openFolder', { path: ROOT });
    await vi.waitFor(() =>
      expect(tree.model.getState().listings.get(ROOT)?.failure).toBe('offline'),
    );
    tree.files.fake.failWith('list', null);
    tree.hosts.setOnline(true);
    await vi.waitFor(() => expect(names(tree.model.getState())).toContain('README.md'));
  });
});

describe('展开收起', () => {
  test('展开时读那一层、订它的变化；收起时退订，再展开先显示旧的、同时重读', async () => {
    const tree = await openTree();
    await openFolder(tree);
    await expandSrc(tree);
    expect(names(tree.model.getState())).toEqual([
      'docs',
      'src',
      'src/lib',
      'src/index.ts',
      'README.md',
      'z-last.txt',
    ]);
    expect(tree.files.watched()).toEqual([ROOT, SRC]);
    await tree.model.dispatch('setExpanded', { path: SRC, isExpanded: false });
    await vi.waitFor(() => expect(tree.model.getState().listings.get(SRC)?.isStale).toBe(true));
    expect(tree.files.watched()).toEqual([ROOT]);
    await tree.model.dispatch('setExpanded', { path: SRC, isExpanded: true });
    expect(names(tree.model.getState())).toContain('src/index.ts');
    await vi.waitFor(() => expect(tree.model.getState().listings.get(SRC)?.isStale).toBe(false));
  });

  test('全部收起；刷新重读看得见的', async () => {
    const tree = await openTree();
    await openFolder(tree);
    await expandSrc(tree);
    const listsBefore = tree.files.fake.calls.filter((call) => call.method === 'list').length;
    await tree.model.dispatch('refresh', {});
    await vi.waitFor(() =>
      expect(tree.files.fake.calls.filter((call) => call.method === 'list').length).toBe(
        listsBefore + 2,
      ),
    );
    await tree.model.dispatch('collapseAll', {});
    expect(names(tree.model.getState())).toEqual(['docs', 'src', 'README.md', 'z-last.txt']);
  });
});

async function watchedTree(): Promise<Tree> {
  const tree = await openTree();
  await openFolder(tree);
  await expandSrc(tree);
  return tree;
}

describe('盘上的变化', () => {
  test('加了一项插到对的位置，删了的拿掉，展开和选中都留着', async () => {
    const tree = await watchedTree();
    await tree.model.dispatch('clickRow', {
      path: `${SRC}/index.ts`,
      isToggle: false,
      isRange: false,
    });
    const added = {
      name: 'b.ts',
      path: `${SRC}/b.ts`,
      kind: 'file',
      hidden: false,
      readable: true,
    } as const;
    tree.files.push(SRC, { kind: 'upsert', entry: added });
    await vi.waitFor(() =>
      expect(names(tree.model.getState())).toEqual([
        'docs',
        'src',
        'src/lib',
        'src/b.ts',
        'src/index.ts',
        'README.md',
        'z-last.txt',
      ]),
    );
    tree.files.push(ROOT, { kind: 'remove', path: `${ROOT}/docs` });
    await vi.waitFor(() => expect(names(tree.model.getState())).not.toContain('docs'));
    expect([...tree.model.getState().selection.selected]).toEqual([`${SRC}/index.ts`]);
  });

  test('变化太多（reset）时重读那一层', async () => {
    const tree = await watchedTree();
    const listsBefore = tree.files.fake.calls.filter((call) => call.method === 'list').length;
    tree.files.push(SRC, { kind: 'reset' });
    await vi.waitFor(() =>
      expect(tree.files.fake.calls.filter((call) => call.method === 'list').length).toBe(
        listsBefore + 1,
      ),
    );
  });
});

describe('键盘和打开', () => {
  test('↓ 从第一行开始，→ 展开、再 → 进第一项，← 回上一级、再 ← 收起；End 到最后一行', async () => {
    const tree = await openTree();
    await openFolder(tree);
    const focus = () => tree.model.getState().selection.focus?.slice(ROOT.length + 1);
    await tree.model.dispatch('moveFocusBy', { offset: 1, isExtend: false });
    await tree.model.dispatch('moveFocusBy', { offset: 1, isExtend: false });
    expect(focus()).toBe('src');
    await tree.model.dispatch('expandOrEnter', {});
    await vi.waitFor(() => expect(names(tree.model.getState())).toContain('src/lib'));
    await tree.model.dispatch('expandOrEnter', {});
    expect(focus()).toBe('src/lib');
    await tree.model.dispatch('collapseOrLeave', {});
    expect(focus()).toBe('src');
    await tree.model.dispatch('collapseOrLeave', {});
    expect(names(tree.model.getState())).not.toContain('src/lib');
    await tree.model.dispatch('moveFocusTo', { edge: 'last', isExtend: true });
    expect(focus()).toBe('z-last.txt');
    expect(tree.model.getState().selection.selected.size).toBe(3);
  });

  test('打开文件发打开请求（⇧↩ 是新卡片），打开文件夹是展开收起', async () => {
    const tree = await openTree();
    await openFolder(tree);
    await tree.model.dispatch('openRow', { path: `${ROOT}/README.md`, placement: 'rule' });
    expect(tree.requests).toEqual([
      {
        kind: FILE_SCENE,
        target: { hostId: TEST_HOST, path: `${ROOT}/README.md`, name: 'README.md' },
        placement: 'rule',
      },
    ]);
    await tree.model.dispatch('clickRow', {
      path: `${ROOT}/z-last.txt`,
      isToggle: false,
      isRange: false,
    });
    await tree.model.dispatch('openFocused', { placement: 'new-card' });
    expect(tree.requests[1]).toMatchObject({ placement: 'new-card' });
    await tree.model.dispatch('openRow', { path: `${ROOT}/docs`, placement: 'rule' });
    expect(tree.model.getState().expanded.has(`${ROOT}/docs`)).toBe(true);
  });
});

describe('存下来的', () => {
  test('存打开的文件夹和展开着的（读回来接着用由端到端的刷新页面验）', async () => {
    const tree = await openTree();
    await openFolder(tree);
    await expandSrc(tree);
    expect(tree.model.snapshot()).toEqual({
      folder: { hostId: TEST_HOST, path: ROOT, name: 'app' },
      expanded: [SRC],
    });
  });
});

async function searchTree(): Promise<Tree> {
  const tree = await openTree();
  await openFolder(tree);
  await tree.model.dispatch('openSearch', {});
  return tree;
}

describe('目录树里找（需求 0078）', () => {
  test('打字就在整个文件夹里找：只留对上的和它们的上级；搜索框空了树照原样', async () => {
    const tree = await searchTree();
    await tree.model.dispatch('setSearchQuery', { query: 'index' });
    await vi.waitFor(() => expect(tree.model.getState().search?.phase).toBe('ready'));
    expect(names(tree.model.getState())).toEqual(['src', 'src/index.ts']);
    expect(tree.model.getState().rows[1]).toMatchObject({ hits: [0, 1, 2, 3, 4] });
    await tree.model.dispatch('setSearchQuery', { query: '' });
    expect(names(tree.model.getState())).toEqual(['docs', 'src', 'README.md', 'z-last.txt']);
  });

  test('结果回来之前接着显示上一次的；新打的字盖过还没回来的那一次', async () => {
    const tree = await searchTree();
    tree.files.fake.setDelay(20);
    await tree.model.dispatch('setSearchQuery', { query: 'read' });
    await tree.model.dispatch('setSearchQuery', { query: 'guide' });
    expect(tree.model.getState().search?.phase).toBe('searching');
    await vi.waitFor(() => expect(tree.model.getState().search?.phase).toBe('ready'));
    expect(names(tree.model.getState())).toEqual(['docs', 'docs/guide.md']);
  });

  test('退出搜索时键盘停着的那一项在树里展开上级、选中、要滚到眼前', async () => {
    const tree = await searchTree();
    await tree.model.dispatch('setSearchQuery', { query: 'a.ts' });
    await vi.waitFor(() => expect(names(tree.model.getState())).toContain('src/lib/a.ts'));
    await tree.model.dispatch('moveFocusTo', { edge: 'last', isExtend: false });
    await tree.model.dispatch('closeSearch', {});
    const state = tree.model.getState();
    expect(state.search).toBeNull();
    expect([...state.expanded].toSorted()).toEqual([SRC, `${SRC}/lib`]);
    expect(state.selection.focus).toBe(`${SRC}/lib/a.ts`);
    expect(state.pendingReveal).toBe(`${SRC}/lib/a.ts`);
    await vi.waitFor(() => expect(names(tree.model.getState())).toContain('src/lib/a.ts'));
    await tree.model.dispatch('revealDone', {});
    expect(tree.model.getState().pendingReveal).toBeNull();
  });

  test('点结果里的文件夹是退出搜索、在树里定位它', async () => {
    const tree = await searchTree();
    await tree.model.dispatch('setSearchQuery', { query: 'lib' });
    await vi.waitFor(() => expect(names(tree.model.getState())).toContain('src/lib'));
    await tree.model.dispatch('openRow', { path: `${SRC}/lib`, placement: 'rule' });
    expect(tree.model.getState()).toMatchObject({ search: null, pendingReveal: `${SRC}/lib` });
    expect(tree.model.getState().expanded.has(SRC)).toBe(true);
  });

  test('连续匹配的开关跟着查询带过去', async () => {
    const tree = await searchTree();
    await tree.model.dispatch('setSearchQuery', { query: 'guide' });
    await tree.model.dispatch('setSearchContiguous', { isContiguous: true });
    const finds = tree.files.fake.calls.filter((call) => call.method === 'findFiles');
    expect(finds.at(-1)?.input).toMatchObject({ query: 'guide', isContiguous: true });
  });

  test('打字定位：选中开头对上的那一行，要滚到眼前', async () => {
    const tree = await openTree();
    await openFolder(tree);
    await tree.model.dispatch('typeToFind', { typed: 'rea' });
    expect(tree.model.getState().selection.focus).toBe(`${ROOT}/README.md`);
    expect(tree.model.getState().pendingReveal).toBe(`${ROOT}/README.md`);
  });
});
