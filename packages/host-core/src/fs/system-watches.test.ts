import * as nodeFs from 'node:fs/promises';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { SYSTEM_TIMERS } from '../timers.ts';
import { DirectoryWatches, WATCH_CATCH_UP_MS, type DirectoryChange } from './directory-watches.ts';
import { manualTimers } from './fs-testing.ts';
import { startSystemWatcher, SystemWatchRegistry } from './system-watches.ts';

// 比对账的等待短一点：还没到点
const BEFORE_DUE_MS = WATCH_CATCH_UP_MS - 1;
// 一直开关的节奏：比对账的等待短
const TOGGLE_EVERY_MS = 300;
const TOGGLE_ROUNDS = 10;
// 系统的事件什么时候送到由系统定，机器忙时晚得多；等的是状态，给足时间
const SYSTEM_EVENT_WAIT = { timeout: 10_000 };

function setUp() {
  const timers = manualTimers();
  const registry = new SystemWatchRegistry(timers);
  const resynced: string[] = [];
  const open = (name: string) => registry.track(() => resynced.push(name));
  return { timers, resynced, open };
}

describe('系统监听的登记处（需求 0167）', () => {
  test('开一个新监听：别的开着的过 500 毫秒各对一次账，新开的不算', () => {
    const { timers, resynced, open } = setUp();
    open('config');
    open('tree');
    timers.advance(BEFORE_DUE_MS);
    expect(resynced).toEqual([]);
    timers.advance(1);
    expect(resynced).toEqual(['config']);
  });

  test('关一个监听：别的开着的对一次账，关掉的不算；关两次只算一次', () => {
    const { timers, resynced, open } = setUp();
    open('config');
    const closeTree = open('tree');
    timers.advance(WATCH_CATCH_UP_MS);
    resynced.length = 0;
    closeTree();
    closeTree();
    timers.advance(WATCH_CATCH_UP_MS);
    expect(resynced).toEqual(['config']);
    expect(timers.pendingCount()).toBe(0);
  });

  test('接连开关几次：从第一次开关算 500 毫秒对一次，最后一次开关 500 毫秒内再对，之后不再对；关掉的不对', () => {
    const { timers, resynced, open } = setUp();
    open('config');
    timers.advance(WATCH_CATCH_UP_MS);
    open('first');
    timers.advance(BEFORE_DUE_MS);
    const closeSecond = open('second');
    timers.advance(1);
    expect(resynced.toSorted()).toEqual(['config', 'first']);
    resynced.length = 0;
    closeSecond();
    timers.advance(WATCH_CATCH_UP_MS);
    expect(resynced.toSorted()).toEqual(['config', 'first']);
    resynced.length = 0;
    timers.advance(WATCH_CATCH_UP_MS);
    expect(resynced).toEqual([]);
    expect(timers.pendingCount()).toBe(0);
  });

  test('一直有开关（每 300 毫秒）：不一直往后推，也不跟着开关的频率，500 毫秒对一次', () => {
    const { timers, resynced, open } = setUp();
    open('kept');
    let close: (() => void) | undefined;
    for (let round = 0; round < TOGGLE_ROUNDS; round += 1) {
      close = close === undefined ? open('toggled') : (close(), undefined);
      timers.advance(TOGGLE_EVERY_MS);
    }
    const keptResyncs = resynced.filter((name) => name === 'kept').length;
    const windows = (TOGGLE_ROUNDS * TOGGLE_EVERY_MS) / WATCH_CATCH_UP_MS;
    expect(keptResyncs).toBeGreaterThanOrEqual(windows - 1);
    expect(keptResyncs).toBeLessThanOrEqual(windows);
  });

  test('要对账的都关了：还排着的那次撤掉，不留计时器', () => {
    const { timers, resynced, open } = setUp();
    const closeFirst = open('first');
    const closeSecond = open('second');
    timers.advance(BEFORE_DUE_MS);
    const closeThird = open('third');
    timers.advance(1);
    expect(resynced.toSorted()).toEqual(['first', 'second']);
    closeFirst();
    closeSecond();
    closeThird();
    expect(timers.pendingCount()).toBe(0);
  });

  test('只有一个监听开开关关：没有别的要对账，不留计时器', () => {
    const { timers, resynced, open } = setUp();
    open('alone')();
    expect(timers.pendingCount()).toBe(0);
    timers.advance(WATCH_CATCH_UP_MS);
    expect(resynced).toEqual([]);
  });
});

describe('系统监听：真实的目录（需求 0167）', () => {
  const roots: string[] = [];
  const stops: (() => void)[] = [];

  afterEach(async () => {
    stops.splice(0).forEach((stop) => stop());
    await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
  });

  async function directory(name: string): Promise<string> {
    const root = await mkdtemp(join(tmpdir(), 'openatelier-system-watch-'));
    roots.push(root);
    const path = join(root, name);
    await mkdir(path);
    return path;
  }

  test('同一进程里另开一个监听：已经开着的那个过一会儿报一次「整个重读」', async () => {
    const watches = new DirectoryWatches({
      fileSystem: nodeFs,
      timers: SYSTEM_TIMERS,
      startWatcher: startSystemWatcher,
    });
    const changes: DirectoryChange[] = [];
    stops.push(watches.watch(await directory('kept'), (change) => changes.push(change)));
    stops.push(watches.watch(await directory('opened'), () => undefined));
    await vi.waitFor(() => expect(changes).toContainEqual({ kind: 'overflow' }), SYSTEM_EVENT_WAIT);
  });
});
