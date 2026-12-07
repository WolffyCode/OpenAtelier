import type { Dirent } from 'node:fs';
import * as nodeFs from 'node:fs/promises';
import { chmod, mkdir, mkdtemp, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, posix } from 'node:path';
import { FS_PAGE_DEFAULT, RemoteError, type FsPage } from '@openatelier/protocol';
import { afterEach, describe, expect, test } from 'vitest';
import type { HostTimers } from '../timers.ts';
import { DirectoryCache, READ_TIMEOUT_MS } from './directory-cache.ts';
import { DirectoryPages, type ListQuery } from './directory-pages.ts';
import type { FileSystem } from './directory-snapshot.ts';

const roots: string[] = [];

afterEach(async () => {
  for (const root of roots.splice(0)) {
    // 测没权限时改过权限，改回来才删得掉
    await chmod(join(root, 'locked'), 0o755).catch(() => undefined);
    await rm(root, { recursive: true, force: true });
  }
});

async function temporaryRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'openatelier-fs-'));
  roots.push(root);
  return root;
}

async function fillDirectory(directory: string, count: number): Promise<void> {
  await mkdir(directory, { recursive: true });
  const names = Array.from({ length: count }, (_, index) => `item-${index}.txt`);
  for (let start = 0; start < names.length; start += 500) {
    await Promise.all(
      names.slice(start, start + 500).map((name) => writeFile(join(directory, name), '')),
    );
  }
}

/** 手动推进的时钟：`advance` 到点的计时器按顺序调。 */
function manualTimers(): HostTimers & { advance(milliseconds: number): void } {
  let current = 0;
  let pending: { at: number; callback: () => void }[] = [];
  return {
    now: () => current,
    schedule(callback, delayMs) {
      const timer = { at: current + delayMs, callback };
      pending.push(timer);
      return () => {
        pending = pending.filter((candidate) => candidate !== timer);
      };
    },
    advance(milliseconds) {
      current += milliseconds;
      const due = pending.filter((timer) => timer.at <= current);
      pending = pending.filter((timer) => timer.at > current);
      for (const timer of due) {
        timer.callback();
      }
    },
  };
}

/** 包一层真实的文件接口：记下查回了几次目录信息、开了几次目录、读出了几项、句柄关没关；能在读到第几项时停住，等测试放行。 */
function recordingFileSystem(options: { pauseAfter?: number } = {}) {
  const record = { statted: 0, opened: 0, pulled: 0, closed: 0 };
  const { promise: paused, resolve: release } = Promise.withResolvers<void>();
  const { promise: pauseReached, resolve: reachedPause } = Promise.withResolvers<void>();
  const fileSystem: FileSystem = {
    ...nodeFs,
    async stat(path) {
      const info = await nodeFs.stat(path);
      record.statted += 1;
      return info;
    },
    async opendir(path, openOptions) {
      record.opened += 1;
      const dir = await nodeFs.opendir(path, openOptions);
      const entries = dir[Symbol.asyncIterator].bind(dir);
      dir[Symbol.asyncIterator] = async function* (): AsyncGenerator<Dirent, undefined> {
        try {
          for await (const dirent of entries()) {
            record.pulled += 1;
            if (record.pulled === options.pauseAfter) {
              reachedPause();
              await paused;
            }
            yield dirent;
          }
        } finally {
          record.closed += 1;
        }
        return undefined;
      };
      return dir;
    },
  };
  return { fileSystem, record, release, pauseReached };
}

function pagesOn(fileSystem: FileSystem, timers: HostTimers = manualTimers()) {
  const cache = new DirectoryCache({
    fileSystem,
    timers,
    hasPackages: true,
    canTrustDirectoryTimes: true,
    excludedPaths: new Set(),
  });
  return { cache, pages: new DirectoryPages({ cache, fileSystem, rules: { path: posix } }) };
}

async function listAll(pages: DirectoryPages, query: ListQuery): Promise<FsPage[]> {
  const result: FsPage[] = [];
  let cursor: string | undefined;
  do {
    const page = await pages.list({ ...query, cursor }, new AbortController().signal);
    result.push(page);
    cursor = page.nextCursor ?? undefined;
  } while (cursor !== undefined);
  return result;
}

async function errorOf(promise: Promise<unknown>): Promise<RemoteError> {
  const error = await promise.then(
    () => undefined,
    (reason: unknown) => reason,
  );
  if (!(error instanceof RemoteError)) {
    throw new Error(`应该是 RemoteError，实际是 ${String(error)}`);
  }
  return error;
}

const NEVER = new AbortController().signal;

describe('分页', () => {
  test('5000 项按默认页长翻完：每项恰好一次，顺序跟一次排好的一样，total 对，最后一页没有游标', async () => {
    const root = await temporaryRoot();
    await fillDirectory(join(root, 'big'), 5000);
    const { pages } = pagesOn(nodeFs);
    const all = await listAll(pages, { path: join(root, 'big') });
    expect(all).toHaveLength(5000 / FS_PAGE_DEFAULT);
    expect(all.every((page) => page.total === 5000)).toBe(true);
    expect(all.at(-1)?.nextCursor).toBeNull();
    const names = all.flatMap((page) => page.entries.map((entry) => entry.name));
    const expected = Array.from({ length: 5000 }, (_, index) => index).map(
      (index) => `item-${index}.txt`,
    );
    expect(names).toEqual(expected);
  });

  test('翻页途中往目录里加、删东西：还是同一次读取结果，没有重复和遗漏', async () => {
    const root = await temporaryRoot();
    const directory = join(root, 'changing');
    await fillDirectory(directory, 30);
    const { pages } = pagesOn(nodeFs);
    const first = await pages.list({ path: directory, limit: 10 }, NEVER);
    await writeFile(join(directory, 'item-0.5.txt'), '');
    await rm(join(directory, 'item-29.txt'));
    const second = await pages.list(
      { path: directory, limit: 10, cursor: first.nextCursor ?? '' },
      NEVER,
    );
    const third = await pages.list(
      { path: directory, limit: 10, cursor: second.nextCursor ?? '' },
      NEVER,
    );
    const names = [first, second, third].flatMap((page) => page.entries.map((entry) => entry.name));
    expect(names).toEqual(Array.from({ length: 30 }, (_, index) => `item-${index}.txt`));
    const fresh = await pages.list({ path: directory, limit: 200 }, NEVER);
    expect(fresh.total).toBe(30);
    expect(fresh.entries.map((entry) => entry.name)).toContain('item-0.5.txt');
    expect(fresh.entries.map((entry) => entry.name)).not.toContain('item-29.txt');
  });

  test('读取结果过期后再拿旧游标：重读目录，从原来的位置接着往下', async () => {
    const root = await temporaryRoot();
    const directory = join(root, 'expiring');
    await fillDirectory(directory, 6);
    const timers = manualTimers();
    const { pages } = pagesOn(nodeFs, timers);
    const first = await pages.list({ path: directory, limit: 3 }, NEVER);
    timers.advance(10 * 60_000);
    const second = await pages.list(
      { path: directory, limit: 3, cursor: first.nextCursor ?? '' },
      NEVER,
    );
    expect(second.entries.map((entry) => entry.name)).toEqual([
      'item-3.txt',
      'item-4.txt',
      'item-5.txt',
    ]);
  });

  test('游标换了目录、排序或筛选再用，回 INVALID_INPUT；乱写的游标也是', async () => {
    const root = await temporaryRoot();
    await fillDirectory(join(root, 'a'), 3);
    const { pages } = pagesOn(nodeFs);
    const first = await pages.list({ path: join(root, 'a'), limit: 1 }, NEVER);
    const cursor = first.nextCursor ?? '';
    const reordered = pages.list(
      { path: join(root, 'a'), cursor, sort: { by: 'name', dir: 'desc' } },
      NEVER,
    );
    expect((await errorOf(reordered)).code).toBe('INVALID_INPUT');
    expect((await errorOf(pages.list({ path: root, cursor }, NEVER))).code).toBe('INVALID_INPUT');
    expect((await errorOf(pages.list({ path: root, cursor: 'garbage' }, NEVER))).code).toBe(
      'INVALID_INPUT',
    );
  });

  test('目录没变过时用上次的读取结果，不再读盘；变了就重读', async () => {
    const root = await temporaryRoot();
    const directory = join(root, 'cached');
    await fillDirectory(directory, 3);
    const { fileSystem, record } = recordingFileSystem();
    const { pages } = pagesOn(fileSystem);
    await pages.list({ path: directory }, NEVER);
    await pages.list({ path: directory }, NEVER);
    expect(record.opened).toBe(1);
    await writeFile(join(directory, 'new.txt'), '');
    const page = await pages.list({ path: directory }, NEVER);
    expect(record.opened).toBe(2);
    expect(page.total).toBe(4);
  });
});

async function sampleDirectory(): Promise<string> {
  const root = await temporaryRoot();
  const directory = join(root, 'sample');
  await mkdir(join(directory, 'Zeta'), { recursive: true });
  await mkdir(join(directory, 'alpha'));
  await mkdir(join(directory, 'Tool.app'));
  await writeFile(join(directory, 'b.md'), '12345');
  await writeFile(join(directory, 'A.TXT'), '1');
  await writeFile(join(directory, 'c10.txt'), '123');
  await writeFile(join(directory, 'c9.txt'), '12');
  await writeFile(join(directory, '.hidden'), '');
  await symlink(join(directory, 'alpha'), join(directory, 'link-to-folder'));
  const times = [
    ['b.md', 3],
    ['A.TXT', 1],
    ['c10.txt', 2],
    ['c9.txt', 4],
  ] as const;
  for (const [name, minutes] of times) {
    const at = new Date(Date.UTC(2026, 0, 1, 0, minutes));
    await utimes(join(directory, name), at, at);
  }
  return directory;
}

async function namesOf(query: ListQuery): Promise<string[]> {
  const { pages } = pagesOn(nodeFs);
  const page = await pages.list(query, NEVER);
  return page.entries.map((entry) => entry.name);
}

const ONLY_FILES = /\.(txt|md|TXT)$/u;

function fileNames(names: string[]): string[] {
  return names.filter((name) => ONLY_FILES.test(name));
}

describe('排序、隐藏和筛选', () => {
  test('默认按名字升序，文件夹（含指向文件夹的链接）在前，应用包算文件；点开头的不列', async () => {
    const path = await sampleDirectory();
    expect(await namesOf({ path })).toEqual([
      'alpha',
      'link-to-folder',
      'Zeta',
      'A.TXT',
      'b.md',
      'c9.txt',
      'c10.txt',
      'Tool.app',
    ]);
  });

  test('按修改时间、大小、种类排，升序降序都对；文件夹仍在前', async () => {
    const path = await sampleDirectory();
    expect(fileNames(await namesOf({ path, sort: { by: 'mtime', dir: 'asc' } }))).toEqual([
      'A.TXT',
      'c10.txt',
      'b.md',
      'c9.txt',
    ]);
    expect(fileNames(await namesOf({ path, sort: { by: 'size', dir: 'desc' } }))).toEqual([
      'b.md',
      'c10.txt',
      'c9.txt',
      'A.TXT',
    ]);
    const byKind = await namesOf({ path, sort: { by: 'kind', dir: 'asc' } });
    expect(byKind.slice(0, 3)).toEqual(['alpha', 'link-to-folder', 'Zeta']);
    expect(byKind.slice(3)).toEqual(['Tool.app', 'b.md', 'A.TXT', 'c9.txt', 'c10.txt']);
  });

  test('showHidden 时列出点开头的，带 hidden: true；hiddenCount 是被藏掉、其余筛选都满足的项数，显示时为 0', async () => {
    const path = await sampleDirectory();
    await mkdir(join(path, '.git'));
    const { pages } = pagesOn(nodeFs);
    const hiding = await pages.list({ path }, NEVER);
    const showing = await pages.list({ path, showHidden: true }, NEVER);
    expect(showing.entries.find((entry) => entry.name === '.hidden')?.hidden).toBe(true);
    expect(showing.entries.find((entry) => entry.name === 'b.md')?.hidden).toBe(false);
    expect(hiding.hiddenCount).toBe(2);
    expect(showing.hiddenCount).toBe(0);
    // 打开显示隐藏文件，列表正好多出 hiddenCount 项
    expect(showing.total).toBe((hiding.total ?? 0) + 2);
    const onlyFolders = await pages.list({ path, filter: { kinds: ['dir'] } }, NEVER);
    expect(onlyFolders.hiddenCount).toBe(1);
  });

  test('按种类筛：只要目录时指向目录的链接也在；按扩展名筛只筛文件；按名字筛不分大小写', async () => {
    const path = await sampleDirectory();
    expect(await namesOf({ path, filter: { kinds: ['dir'] } })).toEqual([
      'alpha',
      'link-to-folder',
      'Zeta',
    ]);
    expect(await namesOf({ path, filter: { kinds: ['file'], extensions: ['.TXT'] } })).toEqual([
      'A.TXT',
      'c9.txt',
      'c10.txt',
    ]);
    expect(await namesOf({ path, filter: { extensions: ['md'] } })).toEqual([
      'alpha',
      'link-to-folder',
      'Zeta',
      'b.md',
    ]);
    expect(await namesOf({ path, filter: { query: 'C1' } })).toEqual(['c10.txt']);
  });

  test('当前页每一项带修改时间，文件带大小，目录不带大小', async () => {
    const path = await sampleDirectory();
    const { pages } = pagesOn(nodeFs);
    const page = await pages.list({ path }, NEVER);
    const file = page.entries.find((entry) => entry.name === 'b.md');
    const folder = page.entries.find((entry) => entry.name === 'alpha');
    expect(file).toMatchObject({
      kind: 'file',
      size: 5,
      mtime: '2026-01-01T00:03:00.000Z',
      readable: true,
    });
    expect(folder).toMatchObject({ kind: 'dir', readable: true });
    expect(folder).not.toHaveProperty('size');
    expect(page.entries.find((entry) => entry.name === 'Tool.app')?.kind).toBe('package');
  });
});

describe('链接和权限', () => {
  test('符号链接列成 symlink：指向目录、文件、悬空、成环都照样列出来，不会卡住', async () => {
    const root = await temporaryRoot();
    const directory = join(root, 'links');
    await mkdir(join(directory, 'folder'), { recursive: true });
    await writeFile(join(directory, 'file.txt'), '');
    await symlink(join(directory, 'folder'), join(directory, 'to-folder'));
    await symlink(join(directory, 'file.txt'), join(directory, 'to-file'));
    await symlink(join(directory, 'gone'), join(directory, 'dangling'));
    await symlink(join(directory, 'loop-b'), join(directory, 'loop-a'));
    await symlink(join(directory, 'loop-a'), join(directory, 'loop-b'));
    const { pages } = pagesOn(nodeFs);
    const page = await pages.list({ path: directory }, NEVER);
    const targets = Object.fromEntries(
      page.entries.map((entry) => [entry.name, entry.linkTarget?.kind]),
    );
    expect(targets).toEqual({
      folder: undefined,
      'to-folder': 'dir',
      'file.txt': undefined,
      'to-file': 'file',
      dangling: 'missing',
      'loop-a': 'loop',
      'loop-b': 'loop',
    });
    expect(page.entries.find((entry) => entry.name === 'dangling')).toMatchObject({
      kind: 'symlink',
      readable: false,
    });
  });

  test('读不了的项 readable: false，整页照常；目录本身读不了回 PERMISSION_DENIED', async () => {
    const root = await temporaryRoot();
    await mkdir(join(root, 'locked'));
    await writeFile(join(root, 'open.txt'), '');
    await chmod(join(root, 'locked'), 0o000);
    const { pages } = pagesOn(nodeFs);
    const page = await pages.list({ path: root }, NEVER);
    expect(page.entries.find((entry) => entry.name === 'locked')?.readable).toBe(false);
    expect(page.entries.find((entry) => entry.name === 'open.txt')?.readable).toBe(true);
    const denied = await errorOf(pages.list({ path: join(root, 'locked') }, NEVER));
    expect(denied.code).toBe('PERMISSION_DENIED');
  });

  test('不存在、是文件回 NOT_FOUND；不是绝对路径回 INVALID_INPUT', async () => {
    const root = await temporaryRoot();
    await writeFile(join(root, 'file.txt'), '');
    const { pages } = pagesOn(nodeFs);
    expect((await errorOf(pages.list({ path: join(root, 'nope') }, NEVER))).code).toBe('NOT_FOUND');
    expect((await errorOf(pages.list({ path: join(root, 'file.txt') }, NEVER))).code).toBe(
      'NOT_FOUND',
    );
    expect((await errorOf(pages.list({ path: 'relative/path' }, NEVER))).code).toBe(
      'INVALID_INPUT',
    );
  });

  test('不出现在结果里的路径（内部引擎的数据目录）不列', async () => {
    const root = await temporaryRoot();
    await mkdir(join(root, 'engine'));
    await mkdir(join(root, 'logs'));
    const cache = new DirectoryCache({
      fileSystem: nodeFs,
      timers: manualTimers(),
      hasPackages: false,
      canTrustDirectoryTimes: true,
      excludedPaths: new Set([join(root, 'engine')]),
    });
    const pages = new DirectoryPages({ cache, fileSystem: nodeFs, rules: { path: posix } });
    const page = await pages.list({ path: root }, NEVER);
    expect(page.entries.map((entry) => entry.name)).toEqual(['logs']);
  });
});

describe('取消和超时', () => {
  test('读大目录时取消：不再往下读，目录句柄关掉', async () => {
    const root = await temporaryRoot();
    const directory = join(root, 'big');
    await fillDirectory(directory, 10_000);
    const { fileSystem, record, release, pauseReached } = recordingFileSystem({ pauseAfter: 3000 });
    const { pages } = pagesOn(fileSystem);
    const controller = new AbortController();
    const listing = pages.list({ path: directory }, controller.signal);
    await pauseReached;
    controller.abort(new Error('换目录了'));
    await expect(listing).rejects.toThrow('换目录了');
    release();
    await expect.poll(() => record.closed).toBe(1);
    expect(record.pulled).toBeLessThan(10_000);
  });

  test('几个请求共用一次读：取消其中一个不影响别的；都取消了这次读才停', async () => {
    const root = await temporaryRoot();
    const directory = join(root, 'shared');
    await fillDirectory(directory, 10_000);
    const first = recordingFileSystem({ pauseAfter: 3000 });
    const { cache } = pagesOn(first.fileSystem);
    const leaving = new AbortController();
    const left = cache.open(directory, leaving.signal);
    const staying = cache.open(directory, NEVER);
    await first.pauseReached;
    // 两个请求各查一次目录信息、读的那次自己再查一次：查回 3 次，两个请求才都搭上了这次读。
    // 机器忙时 staying 可能还没查回来；这时取消 left，这次读就没人等了、照规矩停掉，staying 到了再开一次
    await expect.poll(() => first.record.statted).toBe(3);
    leaving.abort(new Error('走了'));
    await expect(left).rejects.toThrow('走了');
    first.release();
    expect((await staying).entries).toHaveLength(10_000);
    expect(first.record.opened).toBe(1);

    const second = recordingFileSystem({ pauseAfter: 3000 });
    const both = pagesOn(second.fileSystem).cache;
    const controllers = [new AbortController(), new AbortController()];
    const reads = controllers.map((controller) => both.open(directory, controller.signal));
    await second.pauseReached;
    for (const controller of controllers) {
      controller.abort(new Error('都走了'));
    }
    await Promise.all(reads.map((read) => expect(read).rejects.toThrow('都走了')));
    second.release();
    await expect.poll(() => second.record.closed).toBe(1);
    expect(second.record.pulled).toBeLessThan(10_000);
  });

  test('5 秒读不出来回 TIMEOUT；那次读还挂着时，再来的请求接着等它，不再占一个读盘线程', async () => {
    const root = await temporaryRoot();
    let opened = 0;
    const { promise: stuck, resolve: finishOpening } = Promise.withResolvers<void>();
    const hanging: FileSystem = {
      ...nodeFs,
      async opendir(path, options) {
        opened += 1;
        await stuck;
        return nodeFs.opendir(path, options);
      },
    };
    const timers = manualTimers();
    const { pages } = pagesOn(hanging, timers);
    const firstTry = pages.list({ path: root }, NEVER);
    await expect.poll(() => opened).toBe(1);
    timers.advance(READ_TIMEOUT_MS);
    expect((await errorOf(firstTry)).code).toBe('TIMEOUT');
    const secondTry = pages.list({ path: root }, NEVER);
    await Promise.resolve();
    timers.advance(READ_TIMEOUT_MS);
    expect((await errorOf(secondTry)).code).toBe('TIMEOUT');
    expect(opened).toBe(1);
    finishOpening();
    const page = await pages.list({ path: root }, NEVER);
    expect(page.total).toBe(0);
  });
});
