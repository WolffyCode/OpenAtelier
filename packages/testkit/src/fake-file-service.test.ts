import { createCancellation, hostIdSchema } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import { createFakeFileService, FAKE_ICONS, manyFiles } from './fake-file-service.ts';

const hostId = hostIdSchema.parse('host-a');
const HOME = '/data/tester';

function setUp(delayMs = 0) {
  return createFakeFileService({
    hostId,
    home: HOME,
    delayMs,
    entries: {
      [`${HOME}/Developer/quartz`]: 'dir',
      [`${HOME}/Developer/liwa`]: 'dir',
      [`${HOME}/Developer/file10.md`]: { kind: 'file', size: 10, mtime: '2026-12-01T00:00:00Z' },
      [`${HOME}/Developer/file2.md`]: { kind: 'file', size: 300, mtime: '2026-12-03T00:00:00Z' },
      [`${HOME}/Developer/notes.txt`]: 'file',
      [`${HOME}/Developer/.env`]: 'file',
      [`${HOME}/Developer/Locked`]: { kind: 'dir', isReadable: false },
      [`${HOME}/Developer/link`]: { kind: 'symlink', linkTarget: 'dir' },
      [`${HOME}/Library`]: { kind: 'dir', listError: 'TIMEOUT' },
      [`${HOME}/Desktop`]: 'dir',
    },
  });
}

describe('假文件服务：列目录', () => {
  test('文件夹在前，名字按自然顺序；默认不给隐藏的，写明藏了几个', async () => {
    const files = setUp();
    const page = await files.proxy.call('list', { hostId, path: `${HOME}/Developer` });
    expect(page.entries.map((entry) => entry.name)).toEqual([
      'link',
      'liwa',
      'Locked',
      'quartz',
      'file2.md',
      'file10.md',
      'notes.txt',
    ]);
    expect(page).toMatchObject({ total: 7, hiddenCount: 1, nextCursor: null, parent: HOME });
    expect(page.segments.map((segment) => segment.path)).toEqual([
      '/',
      '/data',
      HOME,
      `${HOME}/Developer`,
    ]);
    expect(page.entries.find((entry) => entry.name === 'Locked')?.readable).toBe(false);
    expect(page.entries[0]).toMatchObject({ kind: 'symlink', linkTarget: { kind: 'dir' } });
  });

  test('显示隐藏文件、按大小倒排、按种类和扩展名、名字过滤', async () => {
    const files = setUp();
    const path = `${HOME}/Developer`;
    const shown = await files.proxy.call('list', { hostId, path, showHidden: true });
    expect(shown.entries.map((entry) => entry.name)).toContain('.env');
    expect(shown.hiddenCount).toBe(0);
    const bySize = await files.proxy.call('list', {
      hostId,
      path,
      sort: { by: 'size', dir: 'desc' },
      filter: { kinds: ['file'] },
    });
    expect(bySize.entries.map((entry) => entry.name)).toEqual([
      'file2.md',
      'file10.md',
      'notes.txt',
    ]);
    const markdown = await files.proxy.call('list', {
      hostId,
      path,
      filter: { extensions: ['MD'], query: '10' },
    });
    expect(markdown.entries.map((entry) => entry.name)).toEqual(['file10.md']);
  });

  test('分页：第一页按 limit 给，跟着游标往下翻到完', async () => {
    const files = setUp();
    const path = `${HOME}/Developer`;
    const first = await files.proxy.call('list', { hostId, path, limit: 3 });
    expect(first.entries).toHaveLength(3);
    expect(first.nextCursor).not.toBeNull();
    const second = await files.proxy.call('list', {
      hostId,
      path,
      limit: 1000,
      cursor: first.nextCursor ?? undefined,
    });
    expect(second.entries.map((entry) => entry.name)).toEqual([
      'quartz',
      'file2.md',
      'file10.md',
      'notes.txt',
    ]);
    expect(second.nextCursor).toBeNull();
  });

  test('读不了：不存在、不是目录回 NOT_FOUND，没权限回 PERMISSION_DENIED，受保护的回给定的错误', async () => {
    const files = setUp();
    const list = (path: string) => files.proxy.call('list', { hostId, path });
    await expect(list('/nowhere')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(list(`${HOME}/Developer/notes.txt`)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(list(`${HOME}/Developer/Locked`)).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
    await expect(list(`${HOME}/Library`)).rejects.toMatchObject({ code: 'TIMEOUT' });
  });

  test('别的 host 回 UNAVAILABLE；入参不合契约回 INVALID_INPUT', async () => {
    const files = setUp();
    await expect(
      files.proxy.call('list', { hostId: hostIdSchema.parse('host-b'), path: HOME }),
    ).rejects.toMatchObject({ code: 'UNAVAILABLE' });
    await expect(files.proxy.call('list', { hostId, path: '' })).rejects.toMatchObject({
      code: 'INVALID_INPUT',
    });
  });

  test('能造 5000 项的目录', async () => {
    const files = createFakeFileService({ hostId, home: HOME, entries: manyFiles('/big', 5000) });
    const first = await files.proxy.call('list', { hostId, path: '/big' });
    expect(first.entries).toHaveLength(200);
    expect(first.total).toBe(5000);
  });
});

describe('假文件服务：延迟和取消', () => {
  test('设了延迟就等这么久再回，记下每次调用和结局', async () => {
    const files = setUp(30);
    const startedAt = performance.now();
    await files.proxy.call('stat', { hostId, path: HOME });
    expect(performance.now() - startedAt).toBeGreaterThanOrEqual(25);
    files.setDelay(0);
    await files.proxy.call('stat', { hostId, path: HOME });
    expect(files.calls.map((call) => [call.method, call.outcome])).toEqual([
      ['stat', 'done'],
      ['stat', 'done'],
    ]);
  });

  test('取消信号一到就停下、回 CANCELED；已经取消的马上回', async () => {
    const files = setUp(10_000);
    const cancellation = createCancellation();
    const pending = files.proxy.call('list', { hostId, path: HOME }, cancellation);
    cancellation.cancel();
    await expect(pending).rejects.toMatchObject({ code: 'CANCELED' });
    await expect(
      files.proxy.call('list', { hostId, path: HOME }, cancellation),
    ).rejects.toMatchObject({ code: 'CANCELED' });
    expect(files.calls.map((call) => call.outcome)).toEqual(['canceled', 'canceled']);
  });
});

describe('假文件服务：看一项、常用位置、建议、建文件夹', () => {
  test('stat 回这一项，不存在回 NOT_FOUND', async () => {
    const files = setUp();
    await expect(
      files.proxy.call('stat', { hostId, path: `${HOME}/Developer/file2.md` }),
    ).resolves.toMatchObject({ kind: 'file', size: 300 });
    await expect(files.proxy.call('stat', { hostId, path: '/nowhere' })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  test('places 给主目录和家里有的桌面、文稿、下载，位置里有根', async () => {
    const files = setUp();
    const places = await files.proxy.call('places', { hostId });
    expect(places.favorites).toEqual([
      { label: 'tester', path: HOME, kind: 'home' },
      { label: 'Desktop', path: `${HOME}/Desktop`, kind: 'desktop' },
    ]);
    expect(places.locations).toEqual([{ label: '/', path: '/', kind: 'volume' }]);
    expect(places.known).toEqual({
      home: HOME,
      desktop: `${HOME}/Desktop`,
      documents: null,
      downloads: null,
    });
    expect(places.tags).toEqual([]);
  });

  test('测试摆的访达侧栏：个人收藏照摆的；标签照摆的顺序，tagged 回带它的、还在的项，文件夹在前', async () => {
    const files = createFakeFileService({
      hostId,
      home: HOME,
      entries: { [`${HOME}/Desktop`]: 'dir', [`${HOME}/b.md`]: 'file', [`${HOME}/A`]: 'dir' },
      favorites: [{ label: '桌面', path: `${HOME}/Desktop`, kind: 'desktop' }],
      tags: [
        { name: '红色', color: 'red', paths: [`${HOME}/b.md`, `${HOME}/gone`, `${HOME}/A`] },
        { name: '工作', color: 'none', paths: [] },
      ],
    });
    const places = await files.proxy.call('places', { hostId });
    expect(places.favorites).toEqual([{ label: '桌面', path: `${HOME}/Desktop`, kind: 'desktop' }]);
    expect(places.known.home).toBe(HOME);
    expect(places.tags).toEqual([
      { name: '红色', color: 'red' },
      { name: '工作', color: 'none' },
    ]);
    const red = await files.proxy.call('tagged', { hostId, tag: '红色' });
    expect([red.entries.map((entry) => entry.name), red.isTruncated]).toEqual([
      ['A', 'b.md'],
      false,
    ]);
    const unknown = await files.proxy.call('tagged', { hostId, tag: '没有' });
    expect(unknown.entries).toEqual([]);
  });

  test('图标：默认跟不是 Mac 的 host 一样回 UNAVAILABLE（需求 0070）', async () => {
    const files = setUp();
    const paths = [`${HOME}/Developer/notes.txt`];
    await expect(files.proxy.call('icons', { hostId, paths, size: 'small' })).rejects.toMatchObject(
      {
        code: 'UNAVAILABLE',
      },
    );
  });

  test('图标：打开以后按种类给固定的图，同样的只给一份；不在的是 null', async () => {
    const files = createFakeFileService({
      hostId,
      home: HOME,
      hasIcons: true,
      entries: {
        [`${HOME}/a.md`]: 'file',
        [`${HOME}/b.md`]: 'file',
        [`${HOME}/Folder`]: 'dir',
        [`${HOME}/Tool.app`]: { kind: 'package' },
        [`${HOME}/link`]: { kind: 'symlink', linkTarget: 'missing' },
      },
    });
    const names = ['a.md', 'Folder', 'b.md', 'gone', 'Tool.app', 'link'];
    const paths = names.map((name) => `${HOME}/${name}`);
    const result = await files.proxy.call('icons', { hostId, paths, size: 'large' });
    expect(result).toEqual({
      images: [FAKE_ICONS.document, FAKE_ICONS.folder, FAKE_ICONS.app, FAKE_ICONS.link],
      icons: [0, 1, 0, null, 2, 3],
    });
  });

  test('read：按摆的文字回，没摆的是空文件，标了二进制的不给内容；不是文件 NOT_FOUND（需求 0072）', async () => {
    const mtime = '2026-12-01T00:00:00Z';
    const files = createFakeFileService({
      hostId,
      home: HOME,
      entries: {
        [`${HOME}/README.md`]: { kind: 'file', text: '# 你好', mtime },
        [`${HOME}/empty.txt`]: 'file',
        [`${HOME}/logo.png`]: { kind: 'file', size: 2048, mtime, isBinary: true },
        [`${HOME}/Locked.txt`]: { kind: 'file', isReadable: false },
        [`${HOME}/Folder`]: 'dir',
      },
    });
    const read = (name: string) => files.proxy.call('read', { hostId, path: `${HOME}/${name}` });
    expect(await read('README.md')).toEqual({
      kind: 'text',
      text: '# 你好',
      isTruncated: false,
      size: 4,
      mtime,
    });
    expect(await read('empty.txt')).toMatchObject({ kind: 'text', text: '', size: 0 });
    expect(await read('logo.png')).toEqual({ kind: 'binary', size: 2048, mtime });
    await expect(read('Locked.txt')).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    await expect(read('Folder')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(read('gone.md')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  test('findFiles：文件夹下面名字里有这段字的（不分大小写），带各级；.git 里的不算（需求 0076）', async () => {
    const files = createFakeFileService({
      hostId,
      home: HOME,
      entries: {
        [`${HOME}/app/src/Tree.ts`]: 'file',
        [`${HOME}/app/tree-docs/readme.md`]: 'file',
        [`${HOME}/app/.git/tree`]: 'file',
        [`${HOME}/other/tree.ts`]: 'file',
      },
    });
    const found = await files.proxy.call('findFiles', {
      hostId,
      root: `${HOME}/app`,
      query: 'tree',
    });
    expect(found.items.map((item) => item.path)).toEqual([
      `${HOME}/app/src/Tree.ts`,
      `${HOME}/app/tree-docs`,
    ]);
    expect(found.items[0]).toMatchObject({
      kind: 'file',
      segments: [
        { label: 'src', path: `${HOME}/app/src` },
        { label: 'Tree.ts', path: `${HOME}/app/src/Tree.ts` },
      ],
      hits: [0, 1, 2, 3],
    });
    const onlyFiles = await files.proxy.call('findFiles', {
      hostId,
      root: `${HOME}/app`,
      query: 'tree',
      kinds: ['file'],
      limit: 1,
    });
    expect(onlyFiles).toMatchObject({ isTruncated: false, items: [{ kind: 'file' }] });
    await expect(
      files.proxy.call('findFiles', { hostId, root: `${HOME}/gone`, query: 'x' }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  test('failWith：之后调这个方法都回那个错误，null 恢复', async () => {
    const files = setUp();
    files.failWith('tagged', 'UNAVAILABLE');
    await expect(files.proxy.call('tagged', { hostId, tag: '红色' })).rejects.toMatchObject({
      code: 'UNAVAILABLE',
    });
    expect(files.calls.at(-1)?.outcome).toBe('failed');
    files.failWith('tagged', null);
    await expect(files.proxy.call('tagged', { hostId, tag: '红色' })).resolves.toEqual({
      entries: [],
      isTruncated: false,
    });
  });

  test('suggest：像路径的按最后一段补全（~ 换成主目录），别的按名字找，默认只要目录', async () => {
    const files = setUp();
    const completed = await files.proxy.call('suggest', { hostId, input: '~/Developer/li' });
    expect(completed.items.map((item) => item.path)).toEqual([
      `${HOME}/Developer/link`,
      `${HOME}/Developer/liwa`,
    ]);
    expect(completed.items[0]?.hits).toEqual([0, 1]);
    const searched = await files.proxy.call('suggest', { hostId, input: 'uar' });
    expect(searched.items).toEqual([
      { path: `${HOME}/Developer/quartz`, label: 'quartz', kind: 'dir', hits: [1, 2, 3] },
    ]);
  });

  test('mkdir 建出文件夹，之后列得到；同名回 CONFLICT，名字不对回 INVALID_INPUT', async () => {
    const files = setUp();
    const parent = `${HOME}/Developer`;
    const created = await files.proxy.call('mkdir', { hostId, parent, name: '新项目' });
    expect(created).toMatchObject({ name: '新项目', path: `${parent}/新项目`, kind: 'dir' });
    const page = await files.proxy.call('list', { hostId, path: parent });
    expect(page.entries.map((entry) => entry.name)).toContain('新项目');
    await expect(
      files.proxy.call('mkdir', { hostId, parent, name: '新项目' }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(files.proxy.call('mkdir', { hostId, parent, name: 'a/b' })).rejects.toMatchObject({
      code: 'INVALID_INPUT',
    });
    await expect(files.proxy.call('mkdir', { hostId, parent, name: '..' })).rejects.toMatchObject({
      code: 'INVALID_INPUT',
    });
  });
});

/** 一个目录里所有项的名字，隐藏的也算。 */
async function namesIn(files: ReturnType<typeof setUp>, path: string): Promise<string[]> {
  const page = await files.proxy.call('list', { hostId, path, showHidden: true });
  return page.entries.map((entry) => entry.name);
}

/** 一次调用失败时的错误码；成了是 `undefined`。 */
async function codeOf(promise: Promise<unknown>): Promise<string | undefined> {
  return promise.then(
    () => undefined,
    (error: unknown) => (error instanceof Error ? String(Reflect.get(error, 'code')) : undefined),
  );
}

describe('假文件服务：改盘上的东西（需求 0046）', () => {
  const DEV = `${HOME}/Developer`;

  test('createFile 建出一个文件，之后列得到；同名回 CONFLICT，名字不对回 INVALID_INPUT', async () => {
    const files = setUp();
    const created = await files.proxy.call('createFile', { hostId, parent: DEV, name: 'new.md' });
    expect(created).toMatchObject({ name: 'new.md', path: `${DEV}/new.md`, kind: 'file' });
    expect(await namesIn(files, DEV)).toContain('new.md');
    const again = files.proxy.call('createFile', { hostId, parent: DEV, name: 'new.md' });
    expect(await codeOf(again)).toBe('CONFLICT');
    const invalid = files.proxy.call('createFile', { hostId, parent: DEV, name: 'a/b' });
    expect(await codeOf(invalid)).toBe('INVALID_INPUT');
  });

  test('move：同一个目录里是改名；挪进别的目录后原处没有了，文件夹里面的跟着走', async () => {
    const files = setUp();
    await files.proxy.call('mkdir', { hostId, parent: `${DEV}/quartz`, name: 'src' });
    const renamed = await files.proxy.call('move', {
      hostId,
      source: `${DEV}/notes.txt`,
      parent: DEV,
      name: 'todo.txt',
    });
    expect(renamed.path).toBe(`${DEV}/todo.txt`);
    const moved = await files.proxy.call('move', {
      hostId,
      source: `${DEV}/quartz`,
      parent: `${DEV}/liwa`,
      name: 'quartz',
    });
    expect(moved.path).toBe(`${DEV}/liwa/quartz`);
    expect(await namesIn(files, DEV)).not.toContain('quartz');
    expect(await namesIn(files, `${DEV}/liwa/quartz`)).toEqual(['src']);
  });

  test('copy：原来的不动；重名回 CONFLICT，keepBoth 换个名字，replace 只剩新拷的、被盖掉的进废纸篓', async () => {
    const files = setUp();
    const request = { hostId, source: `${DEV}/file2.md`, parent: DEV, name: 'file10.md' };
    expect(await codeOf(files.proxy.call('copy', request))).toBe('CONFLICT');
    const kept = await files.proxy.call('copy', { ...request, onConflict: 'keepBoth' });
    expect(kept.name).toBe('file10 2.md');
    const replaced = await files.proxy.call('copy', { ...request, onConflict: 'replace' });
    expect(replaced).toMatchObject({ name: 'file10.md', size: 300 });
    expect(await namesIn(files, DEV)).toContain('file2.md');
    expect(files.trashed).toEqual([`${DEV}/file10.md`]);
  });

  test('把文件夹挪进、拷进它自己里面回 INVALID_INPUT；来源不存在回 NOT_FOUND', async () => {
    const files = setUp();
    const into = { hostId, source: `${DEV}/quartz`, parent: `${DEV}/quartz`, name: 'quartz' };
    expect(await codeOf(files.proxy.call('move', into))).toBe('INVALID_INPUT');
    expect(await codeOf(files.proxy.call('copy', into))).toBe('INVALID_INPUT');
    const missing = { hostId, source: `${DEV}/nope`, parent: DEV, name: 'x' };
    expect(await codeOf(files.proxy.call('move', missing))).toBe('NOT_FOUND');
  });

  test('reveal 只记下要显示哪一项；不存在回 NOT_FOUND', async () => {
    const files = setUp();
    await files.proxy.call('reveal', { hostId, path: `${DEV}/liwa` });
    expect(files.revealed).toEqual([`${DEV}/liwa`]);
    expect(await codeOf(files.proxy.call('reveal', { hostId, path: `${DEV}/nope` }))).toBe(
      'NOT_FOUND',
    );
  });

  test('createFile 带文字的读回来是那段文字；重名时 keepBoth 换成「名字 2」，不给回 CONFLICT（需求 0160）', async () => {
    const files = setUp();
    const first = { hostId, parent: DEV, name: '导出.md', text: '# 一' };
    await files.proxy.call('createFile', first);
    const kept = await files.proxy.call('createFile', { ...first, onConflict: 'keepBoth' });
    expect(kept.name).toBe('导出 2.md');
    expect(await codeOf(files.proxy.call('createFile', first))).toBe('CONFLICT');
    const read = await files.proxy.call('read', { hostId, path: `${DEV}/导出.md` });
    expect(read).toMatchObject({ kind: 'text', text: '# 一' });
  });

  test('trash 从目录里没了，记在「废纸篓里有什么」里；根目录、主目录不许动，不存在的回 NOT_FOUND', async () => {
    const files = setUp();
    await files.proxy.call('trash', { hostId, path: `${DEV}/notes.txt` });
    await files.proxy.call('trash', { hostId, path: `${DEV}/liwa` });
    const names = await namesIn(files, DEV);
    expect(names).not.toContain('liwa');
    expect(names).not.toContain('notes.txt');
    expect(files.trashed).toEqual([`${DEV}/notes.txt`, `${DEV}/liwa`]);
    expect(await codeOf(files.proxy.call('trash', { hostId, path: HOME }))).toBe('INVALID_INPUT');
    expect(await codeOf(files.proxy.call('trash', { hostId, path: '/' }))).toBe('INVALID_INPUT');
    expect(await codeOf(files.proxy.call('trash', { hostId, path: `${DEV}/nope` }))).toBe(
      'NOT_FOUND',
    );
  });
});
