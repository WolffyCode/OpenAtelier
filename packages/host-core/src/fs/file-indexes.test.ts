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
// 等的是状态：机器忙时读盘、计时器都会晚好几秒（需求 0121 治的就是这种偶发），默认的 1 秒不够
const STATE_WAIT = { timeout: 10_000 };
// 断言「没发生」时先等这么久：对账那份建完、换上（或者放掉以后还在读盘）都在几十毫秒内，修好以后它们本就该一直不发生，没有可等的信号
const SETTLE_MS = 300;

function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
}

/** 记下读过哪些目录；`gates` 里写了的「第几次读这个目录」卡住，直到对应的 `release` 放开。 */
function gatedOpendir(gates: readonly { readonly path: string; readonly call: number }[]) {
  const opened: string[] = [];
  const held = gates.map(() => Promise.withResolvers<void>());
  const fileSystem: FileSystem = {
    ...nodeFs,
    opendir: async (path, options) => {
      opened.push(path);
      const call = opened.filter((each) => each === path).length;
      const gate = gates.findIndex((each) => each.path === path && each.call === call);
      if (gate >= 0) {
        await held[gate]?.promise;
      }
      return nodeFs.opendir(path, options);
    },
  };
  return {
    fileSystem,
    opens: (path: string) => opened.filter((each) => each === path).length,
    release: (gate: number) => held[gate]?.resolve(),
  };
}

function setUp(fileSystem: FileSystem = nodeFs) {
  const timers = manualTimers();
  const watchers = new Map<string, (relative: string | null) => void>();
  const resyncs = new Map<string, () => void>();
  const stopped: string[] = [];
  const indexes = new FileIndexes({
    entries: { fileSystem, rules: { path: posix }, hasPackages: false },
    timers,
    excludedPaths: new Set(),
    startWatcher: (root, { onChange, onResync }) => {
      watchers.set(root, onChange);
      resyncs.set(root, onResync);
      return () => stopped.push(root);
    },
  });
  const names = async (root: string, query: string) =>
    (await indexes.find({ root, query }, NEVER)).items.map((item) => item.segments.at(-1)?.label);
  return { timers, watchers, resyncs, stopped, indexes, names };
}

/** 第二次读 `.gitignore`（对账那份读到它所在的目录时）卡住，`release` 放开：卡着的时候它已经列过那个目录，之后加的读不到。 */
function secondIgnoreReadHeld() {
  const held = Promise.withResolvers<void>();
  let ignoreReads = 0;
  const fileSystem: FileSystem = {
    ...nodeFs,
    readFile: async (path, encoding) => {
      ignoreReads += 1;
      if (ignoreReads === 2) {
        await held.promise;
      }
      return nodeFs.readFile(path, encoding);
    },
  };
  return { fileSystem, reads: () => ignoreReads, release: () => held.resolve() };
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
    await vi.waitFor(
      async () => expect(await names(root, 'gamma')).toEqual(['gamma.ts']),
      STATE_WAIT,
    );
    await writeFile(join(root, 'delta.ts'), '');
    watchers.get(root)?.(null);
    timers.advance(BATCH_MS);
    await vi.waitFor(
      async () => expect(await names(root, 'delta')).toEqual(['delta.ts']),
      STATE_WAIT,
    );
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
    await vi.waitFor(
      async () => expect(await names(root, 'later')).toEqual(['later.ts']),
      STATE_WAIT,
    );
  });

  test('对账在旁边建、查询不等它；建的期间报来的变化，换上新的以后也在（需求 0121）', async () => {
    // 对账那份读到 a 的时候卡住：它已经列过 a，之后 a 里加的它读不到
    const gate = secondIgnoreReadHeld();
    const { timers, watchers, names } = setUp(gate.fileSystem);
    const root = await folderWith('a/.gitignore', 'a/alpha.ts');
    expect(await names(root, 'alpha')).toEqual(['alpha.ts']);
    // 监听生效前加的，系统没报：只有对账那份里有，找得到它就是换上了
    await writeFile(join(root, 'a', 'later.ts'), '');
    timers.advance(WATCH_CATCH_UP_MS);
    await vi.waitFor(() => expect(gate.reads()).toBe(2), STATE_WAIT);
    let isAnswered = false;
    void names(root, 'alpha').then(() => {
      isAnswered = true;
    });
    await expect.poll(() => isAnswered, STATE_WAIT).toBe(true);
    await writeFile(join(root, 'a', 'during.ts'), '');
    watchers.get(root)?.('a/during.ts');
    expect(await names(root, 'during')).toEqual(['during.ts']);
    gate.release();
    await vi.waitFor(
      async () => expect(await names(root, 'later')).toEqual(['later.ts']),
      STATE_WAIT,
    );
    // 对账那份读 a 时还没有 during.ts，靠建的期间记下的变化补上
    expect(await names(root, 'during')).toEqual(['during.ts']);
  });

  test('同一进程里别的监听开关以后对一次账：在旁边建、查询不等它，系统没报的变化补上（需求 0167）', async () => {
    const gate = secondIgnoreReadHeld();
    const { resyncs, names } = setUp(gate.fileSystem);
    const root = await folderWith('a/.gitignore', 'a/alpha.ts');
    expect(await names(root, 'alpha')).toEqual(['alpha.ts']);
    // 别的监听开关时正在路上的事件丢了：盘上有、系统没报
    await writeFile(join(root, 'a', 'lost.ts'), '');
    resyncs.get(root)?.();
    await vi.waitFor(() => expect(gate.reads()).toBe(2), STATE_WAIT);
    expect(await names(root, 'alpha')).toEqual(['alpha.ts']);
    gate.release();
    await vi.waitFor(
      async () => expect(await names(root, 'lost')).toEqual(['lost.ts']),
      STATE_WAIT,
    );
  });

  test('旁边那份还在建时又要对账：不停掉它，它换上以后再建一份，建它期间没报的变化也补上（需求 0167）', async () => {
    const gate = secondIgnoreReadHeld();
    const { resyncs, names } = setUp(gate.fileSystem);
    const root = await folderWith('a/.gitignore', 'a/alpha.ts');
    expect(await names(root, 'alpha')).toEqual(['alpha.ts']);
    resyncs.get(root)?.();
    await vi.waitFor(() => expect(gate.reads()).toBe(2), STATE_WAIT);
    // 在建的那份已经列过 a：这之后丢的变化它读不到，要靠再建一份
    await writeFile(join(root, 'a', 'lost.ts'), '');
    resyncs.get(root)?.();
    await settle();
    expect(gate.reads()).toBe(2);
    gate.release();
    await vi.waitFor(
      async () => expect(await names(root, 'lost')).toEqual(['lost.ts']),
      STATE_WAIT,
    );
    expect(gate.reads()).toBe(3);
  });

  test('首份清单还没建好时不开建对账那份，建好以后才开建；等首份的查询照常答（需求 0121）', async () => {
    const root = await temporaryRoot();
    await mkdir(join(root, 'sub'));
    await writeFile(join(root, 'sub', 'x.ts'), '');
    const gated = gatedOpendir([{ path: join(root, 'sub'), call: 1 }]);
    const { timers, stopped, indexes } = setUp(gated.fileSystem);
    const first = indexes.find({ root, query: 'x' }, NEVER);
    await vi.waitFor(() => expect(gated.opens(join(root, 'sub'))).toBe(1), STATE_WAIT);
    timers.advance(WATCH_CATCH_UP_MS);
    // 开建要是不等首份，从排下去到读根目录只隔几个微任务：让出一轮，这时就该读过第二遍根目录了
    await new Promise((resolve) => setImmediate(resolve));
    expect(gated.opens(root)).toBe(1);
    gated.release(0);
    const found = await first;
    expect(found.items.map((item) => item.segments.at(-1)?.label)).toEqual(['x.ts']);
    await vi.waitFor(() => expect(gated.opens(root)).toBe(2), STATE_WAIT);
    expect(stopped).toEqual([]);
  });

  test('换上对账那份时手上那份正在改一批：等它改完再换，清单和监听都不放掉（需求 0121）', async () => {
    const root = await folderWith('a.ts');
    const fresh = join(root, 'fresh');
    const gated = gatedOpendir([{ path: fresh, call: 1 }]);
    const { timers, watchers, stopped, names } = setUp(gated.fileSystem);
    expect(await names(root, 'a')).toEqual(['a.ts']);
    // 监听生效前加的，系统没报：只有对账那份里有，找得到它就是换上了
    await writeFile(join(root, 'later.ts'), '');
    await mkdir(fresh);
    await writeFile(join(fresh, 'x.ts'), '');
    watchers.get(root)?.('fresh');
    timers.advance(BATCH_MS);
    // 手上那份把新目录 fresh 改进去，卡在读它上；对账那份接着建好
    await vi.waitFor(() => expect(gated.opens(fresh)).toBe(1), STATE_WAIT);
    timers.advance(WATCH_CATCH_UP_MS);
    await vi.waitFor(() => expect(gated.opens(fresh)).toBe(2), STATE_WAIT);
    await settle();
    gated.release(0);
    await vi.waitFor(
      async () => expect(await names(root, 'later')).toEqual(['later.ts']),
      STATE_WAIT,
    );
    expect(await names(root, 'x')).toEqual(['x.ts']);
    expect(stopped).toEqual([]);
  });

  test('对账期间来了说不清哪里变了的、手上那份正原地重建：换上时等它的查询照常答（需求 0121）', async () => {
    const root = await temporaryRoot();
    const sub = join(root, 'sub');
    await mkdir(sub);
    await writeFile(join(sub, 'x.ts'), '');
    // 第 2 次读 sub 是对账那份，第 3 次是手上那份原地重建
    const gated = gatedOpendir([
      { path: sub, call: 2 },
      { path: sub, call: 3 },
    ]);
    const { timers, watchers, indexes } = setUp(gated.fileSystem);
    await indexes.find({ root, query: 'x' }, NEVER);
    timers.advance(WATCH_CATCH_UP_MS);
    await vi.waitFor(() => expect(gated.opens(sub)).toBe(2), STATE_WAIT);
    watchers.get(root)?.(null);
    timers.advance(BATCH_MS);
    await vi.waitFor(() => expect(gated.opens(sub)).toBe(3), STATE_WAIT);
    const pending = indexes.find({ root, query: 'x' }, NEVER);
    gated.release(0);
    await settle();
    gated.release(1);
    const found = await pending;
    expect(found.items.map((item) => item.segments.at(-1)?.label)).toEqual(['x.ts']);
  });

  test('对账期间来过说不清哪里变了的：换上以后整份再建一遍，对账那份没读到的也找得到（需求 0121）', async () => {
    const root = await folderWith('a/.gitignore', 'a/alpha.ts');
    const folder = join(root, 'a');
    // 第 2 次读 .gitignore 是对账那份：它已经列过 a，卡在读 a 的 .gitignore 上
    const ignoreHeld = Promise.withResolvers<void>();
    let ignoreReads = 0;
    const { timers, watchers, names } = setUp({
      ...nodeFs,
      readFile: async (path, encoding) => {
        ignoreReads += 1;
        if (ignoreReads === 2) {
          await ignoreHeld.promise;
        }
        return nodeFs.readFile(path, encoding);
      },
    });
    expect(await names(root, 'alpha')).toEqual(['alpha.ts']);
    timers.advance(WATCH_CATCH_UP_MS);
    await vi.waitFor(() => expect(ignoreReads).toBe(2), STATE_WAIT);
    watchers.get(root)?.(null);
    expect(await names(root, 'alpha')).toEqual(['alpha.ts']);
    // 手上那份已经原地重建过了；这之后加的、系统没报的，只有换上以后那一遍整份重建能看到
    await writeFile(join(folder, 'late.ts'), '');
    ignoreHeld.resolve();
    await vi.waitFor(
      async () => expect(await names(root, 'late')).toEqual(['late.ts']),
      STATE_WAIT,
    );
  });

  test('查询等着的那一批改完时正赶上换上对账那份：等换上和补改都做完再查，不少掉建的期间报来的（需求 0121）', async () => {
    const root = await folderWith('sub/.gitignore', 'sub/old.ts');
    const sub = join(root, 'sub');
    const added = join(sub, 'new.ts');
    // 对账那份第 2 次读 sub/.gitignore 时卡住（它已经列过 sub）；手上那份去看 new.ts 的样子时卡住
    const ignoreHeld = Promise.withResolvers<void>();
    const statHeld = Promise.withResolvers<void>();
    let ignoreReads = 0;
    const { timers, watchers, indexes, names } = setUp({
      ...nodeFs,
      readFile: async (path, encoding) => {
        ignoreReads += 1;
        if (ignoreReads === 2) {
          await ignoreHeld.promise;
        }
        return nodeFs.readFile(path, encoding);
      },
      lstat: async (path) => {
        if (path === added) {
          await statHeld.promise;
        }
        return nodeFs.lstat(path);
      },
    });
    expect(await names(root, 'old')).toEqual(['old.ts']);
    timers.advance(WATCH_CATCH_UP_MS);
    await vi.waitFor(() => expect(ignoreReads).toBe(2), STATE_WAIT);
    await writeFile(added, '');
    watchers.get(root)?.('sub/new.ts');
    const pending = indexes.find({ root, query: 'new' }, NEVER);
    ignoreHeld.resolve();
    // 对账那份建好、换上排到手上那一批后面
    await settle();
    statHeld.resolve();
    const found = await pending;
    expect(found.items.map((item) => item.segments.at(-1)?.label)).toEqual(['new.ts']);
  });

  test('查询只等它开始时排着的那几批：之后排进来、一直没改完的那批不挡它（需求 0121）', async () => {
    // 两批变化各自卡在去看它的样子上
    const firstHeld = Promise.withResolvers<void>();
    const laterHeld = Promise.withResolvers<void>();
    let firstStats = 0;
    const { timers, watchers, indexes, names } = setUp({
      ...nodeFs,
      lstat: async (path) => {
        if (path.endsWith(`${posix.sep}first-change`)) {
          firstStats += 1;
          await firstHeld.promise;
        }
        if (path.endsWith(`${posix.sep}later-change`)) {
          await laterHeld.promise;
        }
        return nodeFs.lstat(path);
      },
    });
    const root = await folderWith('a.ts');
    expect(await names(root, 'a')).toEqual(['a.ts']);
    watchers.get(root)?.('first-change');
    let isAnswered = false;
    const pending = indexes.find({ root, query: 'a' }, NEVER).then(() => {
      isAnswered = true;
    });
    // 查询已经把攒着的那批冲下去、在等它了，后面才又排进一批
    await vi.waitFor(() => expect(firstStats).toBe(1), STATE_WAIT);
    watchers.get(root)?.('later-change');
    timers.advance(BATCH_MS);
    firstHeld.resolve();
    await vi.waitFor(() => expect(isAnswered).toBe(true), STATE_WAIT);
    laterHeld.resolve();
    await pending;
  });

  test('放掉以后它手上那一批才失败：只放掉它自己，不连同一个文件夹新建的那份一起放掉（需求 0121）', async () => {
    const root = await folderWith('a.ts');
    const fresh = join(root, 'fresh');
    // 手上那份把新目录 fresh 改进去时，卡在去看 fresh 的样子上
    const statHeld = Promise.withResolvers<void>();
    let freshStats = 0;
    const { timers, watchers, stopped, names } = setUp({
      ...nodeFs,
      lstat: async (path) => {
        if (path === fresh) {
          freshStats += 1;
          if (freshStats === 1) {
            await statHeld.promise;
          }
        }
        return nodeFs.lstat(path);
      },
    });
    expect(await names(root, 'a')).toEqual(['a.ts']);
    await mkdir(fresh);
    await writeFile(join(fresh, 'x.ts'), '');
    watchers.get(root)?.('fresh');
    timers.advance(BATCH_MS);
    await vi.waitFor(() => expect(freshStats).toBe(1), STATE_WAIT);
    // 再开 8 份清单，这一份被放掉；再找一次，同一个文件夹建出新的一份
    for (let index = 0; index < MAX_INDEXES; index += 1) {
      timers.advance(1);
      await names(await folderWith(`h${String(index)}.ts`), 'h');
    }
    expect(stopped).toEqual([root]);
    expect(await names(root, 'x')).toEqual(['x.ts']);
    statHeld.resolve();
    await settle();
    expect(stopped.filter((path) => path === root)).toHaveLength(1);
    expect(await names(root, 'x')).toEqual(['x.ts']);
  });

  test('放掉清单时对账那份一起停下，不再读盘（需求 0121）', async () => {
    const root = await folderWith('sub/deep/x.ts');
    const sub = join(root, 'sub');
    const gated = gatedOpendir([{ path: sub, call: 2 }]);
    const { timers, stopped, names } = setUp(gated.fileSystem);
    expect(await names(root, 'x')).toEqual(['x.ts']);
    timers.advance(WATCH_CATCH_UP_MS);
    await vi.waitFor(() => expect(gated.opens(sub)).toBe(2), STATE_WAIT);
    // 再开 8 份清单，最久没用的这一份被放掉
    for (let index = 0; index < MAX_INDEXES; index += 1) {
      timers.advance(1);
      await names(await folderWith(`h${String(index)}.ts`), 'h');
    }
    expect(stopped).toEqual([root]);
    gated.release(0);
    await settle();
    expect(gated.opens(join(sub, 'deep'))).toBe(1);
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
