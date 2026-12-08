import { EventEmitter } from 'node:events';
import { watch } from 'node:fs';
import * as nodeFs from 'node:fs/promises';
import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { SYSTEM_TIMERS } from '../timers.ts';
import {
  DirectoryWatches,
  type DirectoryChange,
  type DirectoryWatcher,
  type StartWatcher,
} from './directory-watches.ts';

const roots: string[] = [];
const stops: (() => void)[] = [];

// 系统的事件什么时候送到由系统定，机器忙时晚得多（负载 13 时实测过 1 秒以上）；等的是状态，给足时间
const SYSTEM_EVENT_WAIT = { timeout: 10_000 };
// 比合并的窗口长得多：系统还没送来的事件也该到了
const SETTLE_MS = 200;
const MAX_NAMES_PER_BATCH = 200;
const READY_PROBE_PREFIX = '.ready-';

afterEach(async () => {
  for (const stop of stops.splice(0)) {
    stop();
  }
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function temporaryDirectory(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'openatelier-watch-'));
  roots.push(root);
  const directory = join(root, 'watched');
  await mkdir(directory);
  return directory;
}

function watchesWith(startWatcher: StartWatcher): DirectoryWatches {
  return new DirectoryWatches({ fileSystem: nodeFs, timers: SYSTEM_TIMERS, startWatcher });
}

/** 在真实目录上用系统的监听看着，记下报来的每一批。 */
async function watchedDirectory(): Promise<{
  directory: string;
  watches: DirectoryWatches;
  changes: DirectoryChange[];
  stop: () => void;
}> {
  const directory = await temporaryDirectory();
  const watches = watchesWith((path) => watch(path, { persistent: false }));
  const changes: DirectoryChange[] = [];
  const stop = watches.watch(directory, (change) => changes.push(change));
  stops.push(stop);
  await untilWatching(directory, changes);
  return { directory, watches, changes, stop };
}

/**
 * 等系统的监听真的生效：它是异步起来的，起来之前的变化永远收不到（文件服务订阅时另外补对一次账），什么时候起来说不准，
 * 负载尖峰时 100 毫秒都不够（需求 0121）。每次往里写一个新的探针文件，报上来一个就是生效了，之后的变化都收得到。
 */
async function untilWatching(directory: string, changes: DirectoryChange[]): Promise<void> {
  let probes = 0;
  await expect
    .poll(async () => {
      probes += 1;
      await writeFile(join(directory, `${READY_PROBE_PREFIX}${String(probes)}`), '');
      return changedNames(changes).some((name) => name.startsWith(READY_PROBE_PREFIX));
    }, SYSTEM_EVENT_WAIT)
    .toBe(true);
  // 探针的事件可能分几批报完：等这一轮合并的窗口过去再清，后面的用例只看自己的变化
  await afterCoalescing();
  changes.length = 0;
}

/** 能手动发事件的监听：一口气发出去的事件都落在同一个合并窗口里，不看系统什么时候送到。 */
function manualWatcher(): DirectoryWatcher & {
  emit(event: 'change', eventType: string, name: string | null): void;
} {
  return Object.assign(new EventEmitter(), { close: () => undefined });
}

function changedNames(changes: readonly DirectoryChange[]): string[] {
  return changes.flatMap((change) => (change.kind === 'names' ? change.names : []));
}

// 等这一轮合并的窗口过去，后面的变化单独成批
function afterCoalescing(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
}

describe('看目录', () => {
  test('加、改名、删一项：报出变了的名字', async () => {
    const { directory, changes } = await watchedDirectory();
    await writeFile(join(directory, 'a.txt'), '');
    await expect.poll(() => changedNames(changes), SYSTEM_EVENT_WAIT).toContain('a.txt');
    await afterCoalescing();
    await rename(join(directory, 'a.txt'), join(directory, 'b.txt'));
    await expect.poll(() => changedNames(changes), SYSTEM_EVENT_WAIT).toContain('b.txt');
    await afterCoalescing();
    changes.length = 0;
    await rm(join(directory, 'b.txt'));
    await expect.poll(() => changedNames(changes), SYSTEM_EVENT_WAIT).toContain('b.txt');
  });

  test('连着来的变化攒一小会儿合成一批；一批太多、或者系统没说是哪一项，报 overflow 让订阅方整个重读', async () => {
    const directory = await temporaryDirectory();
    const watcher = manualWatcher();
    const changes: DirectoryChange[] = [];
    stops.push(watchesWith(() => watcher).watch(directory, (change) => changes.push(change)));

    const files = Array.from({ length: 20 }, (_, index) => `f${index}`);
    for (const name of files) {
      watcher.emit('change', 'rename', name);
    }
    await expect.poll(() => changes).toEqual([{ kind: 'names', names: files }]);
    await afterCoalescing();
    expect(changes).toHaveLength(1);

    for (let index = 0; index <= MAX_NAMES_PER_BATCH; index += 1) {
      watcher.emit('change', 'rename', `g${index}`);
    }
    await expect.poll(() => changes.at(-1)).toEqual({ kind: 'overflow' });
    watcher.emit('change', 'rename', null);
    await expect.poll(() => changes).toHaveLength(3);
    expect(changes.at(-1)).toEqual({ kind: 'overflow' });
  });

  test('目录本身被删了报「不在了」，之后不再报', async () => {
    const { directory, changes } = await watchedDirectory();
    await rm(directory, { recursive: true });
    await expect
      .poll(() => changes.map((change) => change.kind), SYSTEM_EVENT_WAIT)
      .toContain('gone');
    await mkdir(directory);
    await writeFile(join(directory, 'again.txt'), '');
    await afterCoalescing();
    expect(changes.filter((change) => change.kind === 'gone')).toHaveLength(1);
    expect(changes.at(-1)?.kind).toBe('gone');
  });

  test('退订后不再报；同一个目录的另一个订阅照常', async () => {
    const { directory, watches, changes, stop } = await watchedDirectory();
    const others: DirectoryChange[] = [];
    const stopOther = watches.watch(directory, (change) => others.push(change));
    // 建目录本身的事件可能在监听起来时才报进来，不算
    changes.length = 0;
    stop();
    await writeFile(join(directory, 'x.txt'), '');
    await expect.poll(() => changedNames(others), SYSTEM_EVENT_WAIT).toContain('x.txt');
    expect(changes).toHaveLength(0);
    stopOther();
    const seen = others.length;
    await writeFile(join(directory, 'y.txt'), '');
    await afterCoalescing();
    expect(others).toHaveLength(seen);
  });
});
