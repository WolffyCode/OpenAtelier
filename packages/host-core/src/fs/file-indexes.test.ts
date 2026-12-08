import * as nodeFs from 'node:fs/promises';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { join, posix } from 'node:path';
import { describe, expect, test, vi } from 'vitest';
import type { FileSystem } from './directory-snapshot.ts';
import { WATCH_CATCH_UP_MS } from './directory-watches.ts';
import { FileIndexes } from './file-indexes.ts';
import { codeOf, manualTimers, temporaryRoots } from './fs-testing.ts';

const temporaryRoot = temporaryRoots('openatelier-fs-indexes-');
const NEVER = new AbortController().signal;
const IDLE_MS = 600_000;
const BATCH_MS = 100;
const MAX_INDEXES = 8;

function setUp(fileSystem: FileSystem = nodeFs) {
  const timers = manualTimers();
  const watchers = new Map<string, (relative: string | null) => void>();
  const stopped: string[] = [];
  const indexes = new FileIndexes({
    entries: { fileSystem, rules: { path: posix }, hasPackages: false },
    timers,
    excludedPaths: new Set(),
    startWatcher: (root, onChange) => {
      watchers.set(root, onChange);
      return () => stopped.push(root);
    },
  });
  const names = async (root: string, query: string) =>
    (await indexes.find({ root, query }, NEVER)).items.map((item) => item.segments.at(-1)?.label);
  return { timers, watchers, stopped, indexes, names };
}

async function folderWith(...files: string[]): Promise<string> {
  const root = await temporaryRoot();
  for (const file of files) {
    await mkdir(join(root, file, '..'), { recursive: true });
    await writeFile(join(root, file), '');
  }
  return root;
}

describe('各个文件夹的文件清单', () => {
  test('第一次找时建清单、订整个文件夹；之后同一个文件夹共用一份', async () => {
    const { watchers, names } = setUp();
    const root = await folderWith('a/alpha.ts', 'beta.ts');
    expect(await names(root, 'alpha')).toEqual(['alpha.ts']);
    expect(await names(root, 'beta')).toEqual(['beta.ts']);
    expect([...watchers.keys()]).toEqual([root]);
  });

  test('盘上变了攒 100 毫秒一批改进清单；说不清哪里变了就整个重建', async () => {
    const { timers, watchers, names } = setUp();
    const root = await folderWith('a/alpha.ts');
    await names(root, 'alpha');
    await writeFile(join(root, 'a', 'gamma.ts'), '');
    watchers.get(root)?.('a/gamma.ts');
    timers.advance(BATCH_MS);
    await vi.waitFor(async () => expect(await names(root, 'gamma')).toEqual(['gamma.ts']));
    await writeFile(join(root, 'delta.ts'), '');
    watchers.get(root)?.(null);
    timers.advance(BATCH_MS);
    await vi.waitFor(async () => expect(await names(root, 'delta')).toEqual(['delta.ts']));
  });

  test('文件服务自己改的不等监听报，下一次找就对得上；攒着没到点的变化找之前先改进去（需求 0079）', async () => {
    const { watchers, indexes, names } = setUp();
    const root = await folderWith('a/alpha.ts', 'outside/skip.ts');
    await names(root, 'alpha');
    await rename(join(root, 'a', 'alpha.ts'), join(root, 'a', 'omega.ts'));
    indexes.noteChanged([
      join(root, 'a', 'alpha.ts'),
      join(root, 'a', 'omega.ts'),
      '/elsewhere/x.ts',
    ]);
    expect(await names(root, 'alpha')).toEqual([]);
    expect(await names(root, 'omega')).toEqual(['omega.ts']);
    await writeFile(join(root, 'a', 'gamma.ts'), '');
    watchers.get(root)?.('a/gamma.ts');
    expect(await names(root, 'gamma')).toEqual(['gamma.ts']);
  });

  test('系统的监听是异步起来的：开监听过一会儿在旁边从头建一份换上，监听起来之前盘上加的文件也找得到（需求 0121）', async () => {
    const { timers, names } = setUp();
    const root = await folderWith('a/alpha.ts');
    expect(await names(root, 'alpha')).toEqual(['alpha.ts']);
    // 监听还没生效时加的：系统不会报
    await writeFile(join(root, 'a', 'later.ts'), '');
    timers.advance(WATCH_CATCH_UP_MS - 1);
    expect(await names(root, 'later')).toEqual([]);
    timers.advance(1);
    await vi.waitFor(async () => expect(await names(root, 'later')).toEqual(['later.ts']));
  });

  test('对账在旁边建、查询不等它；建的期间报来的变化，换上新的以后也在（需求 0121）', async () => {
    // 第二次读 .gitignore（对账那份读到 a 的时候）卡住：它已经列过 a，之后 a 里加的它读不到
    const held = Promise.withResolvers<void>();
    let ignoreReads = 0;
    const { timers, watchers, names } = setUp({
      ...nodeFs,
      readFile: async (path, encoding) => {
        ignoreReads += 1;
        if (ignoreReads === 2) {
          await held.promise;
        }
        return nodeFs.readFile(path, encoding);
      },
    });
    const root = await folderWith('a/.gitignore', 'a/alpha.ts');
    expect(await names(root, 'alpha')).toEqual(['alpha.ts']);
    // 监听生效前加的，系统没报：只有对账那份里有，找得到它就是换上了
    await writeFile(join(root, 'a', 'later.ts'), '');
    timers.advance(WATCH_CATCH_UP_MS);
    await vi.waitFor(() => expect(ignoreReads).toBe(2));
    let isAnswered = false;
    void names(root, 'alpha').then(() => {
      isAnswered = true;
    });
    await expect.poll(() => isAnswered).toBe(true);
    await writeFile(join(root, 'a', 'during.ts'), '');
    watchers.get(root)?.('a/during.ts');
    expect(await names(root, 'during')).toEqual(['during.ts']);
    held.resolve();
    await vi.waitFor(async () => expect(await names(root, 'later')).toEqual(['later.ts']));
    // 对账那份读 a 时还没有 during.ts，靠建的期间记下的变化补上
    expect(await names(root, 'during')).toEqual(['during.ts']);
  });

  test('10 分钟没人找就放掉、退订；最多留 8 份，多了先放最久没用的', async () => {
    const { timers, stopped, names } = setUp();
    const roots = await Promise.all(
      Array.from({ length: MAX_INDEXES + 1 }, (_unused, index) =>
        folderWith(`f${String(index)}.ts`),
      ),
    );
    for (const [index, root] of roots.entries()) {
      timers.advance(1);
      await names(root, `f${String(index)}`);
    }
    expect(stopped).toEqual([roots[0]]);
    timers.advance(IDLE_MS);
    expect(stopped.toSorted()).toEqual(roots.toSorted());
  });

  test('放掉的清单连同还没到点的对账一起取消，不留等着的定时器（需求 0121）', async () => {
    const { timers, stopped, names } = setUp();
    const roots = await Promise.all(
      Array.from({ length: MAX_INDEXES + 1 }, (_unused, index) =>
        folderWith(`g${String(index)}.ts`),
      ),
    );
    for (const [index, root] of roots.entries()) {
      timers.advance(1);
      await names(root, `g${String(index)}`);
    }
    expect(stopped).toEqual([roots[0]]);
    // 留着的每份清单各有「10 分钟没人找」和「到点对账」两个，放掉的那份一个不剩
    expect(timers.pendingCount()).toBe(MAX_INDEXES * 2);
  });

  test('文件夹不存在、是文件回 NOT_FOUND，相对路径 INVALID_INPUT', async () => {
    const { indexes } = setUp();
    const root = await folderWith('only.ts');
    const find = (path: string) => indexes.find({ root: path, query: 'x' }, NEVER);
    expect(await codeOf(find(join(root, 'nope')))).toBe('NOT_FOUND');
    expect(await codeOf(find(join(root, 'only.ts')))).toBe('NOT_FOUND');
    expect(await codeOf(find('relative'))).toBe('INVALID_INPUT');
  });

  test('调用方取消时不再等清单建好', async () => {
    const { indexes } = setUp();
    const root = await folderWith('a.ts');
    const controller = new AbortController();
    const finding = indexes.find({ root, query: 'a' }, controller.signal);
    controller.abort(new Error('不要了'));
    await expect(finding).rejects.toThrow('不要了');
  });
});
