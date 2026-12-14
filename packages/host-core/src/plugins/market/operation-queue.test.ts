import { describe, expect, test, vi } from 'vitest';
import { manualTimers } from '../../fs/fs-testing.ts';
import { HOLD_LIMIT_MS, OperationQueue } from './operation-queue.ts';

const CARD = 'openatelier.test-echo-card';
const SERVICE = 'openatelier.test-echo';
const VERIFYING = { kind: 'verifying' } as const;

// 让已经能往下走的 promise 都走完
async function settle(): Promise<void> {
  for (let round = 0; round < 10; round += 1) {
    await Promise.resolve();
  }
}

function setUp() {
  const timers = manualTimers();
  return { timers, queue: new OperationQueue(timers) };
}

describe('插件操作队列（需求 0254 A10）', () => {
  test('同一个插件同时只有一个操作：再开回 CONFLICT「正在进行别的操作」；结束了就空出来', () => {
    const { queue } = setUp();
    const first = queue.begin([CARD, SERVICE], VERIFYING);
    expect(() => queue.begin([SERVICE], VERIFYING)).toThrow(
      expect.objectContaining({
        code: 'CONFLICT',
        message: expect.stringContaining('正在进行别的操作'),
      }),
    );
    expect(queue.operationOf(CARD)).toMatchObject({ id: first.id, step: VERIFYING });
    queue.finish(first.id);
    expect(queue.operationOf(CARD)).toBeUndefined();
    expect(() => queue.begin([SERVICE], VERIFYING)).not.toThrow();
  });

  test('开的时候不知道管谁的操作（本地导入）：读出 id 再占上；两个读出同一个 id，后占的回 CONFLICT，前一个照旧', () => {
    const { queue } = setUp();
    const first = queue.begin([], VERIFYING);
    const second = queue.begin([], VERIFYING);
    expect(queue.operationOf(CARD)).toBeUndefined();
    queue.claim(first.id, [CARD]);
    expect(() => queue.claim(second.id, [CARD])).toThrow(
      expect.objectContaining({
        code: 'CONFLICT',
        message: expect.stringContaining('正在进行别的操作'),
      }),
    );
    expect(queue.operationOf(CARD)).toMatchObject({ id: first.id, pluginIds: [CARD] });
    queue.claim(first.id, [CARD]);
    expect(queue.operationOf(CARD)?.pluginIds).toEqual([CARD]);
    expect(() => queue.begin([CARD], VERIFYING)).toThrow(
      expect.objectContaining({ code: 'CONFLICT' }),
    );
    queue.finish(first.id);
    expect(() => queue.claim(first.id, [SERVICE])).toThrow(
      expect.objectContaining({ code: 'CANCELED' }),
    );
    queue.claim(second.id, [CARD]);
    expect(queue.operationOf(CARD)?.id).toBe(second.id);
  });

  test('换上一次只换一个：后来的排着，前一个换完才换', async () => {
    const { queue } = setUp();
    const first = queue.begin([CARD], VERIFYING);
    const second = queue.begin([SERVICE], VERIFYING);
    const { promise: firstHangs, resolve: finishFirst } = Promise.withResolvers<void>();
    const order: string[] = [];
    const firstSwap = queue.swap(first.id, async () => {
      order.push('第一个开始');
      await firstHangs;
      order.push('第一个完');
    });
    const secondSwap = queue.swap(second.id, async () => {
      order.push('第二个');
    });
    await settle();
    expect(order).toEqual(['第一个开始']);
    expect(queue.operationOf(SERVICE)?.step).toEqual({ kind: 'queued' });
    finishFirst();
    await Promise.all([firstSwap, secondSwap]);
    expect(order).toEqual(['第一个开始', '第一个完', '第二个']);
  });

  test('取消：排队中马上回 CANCELED、不换；换上中回 CONFLICT；后面排着的照样等前面那个换完', async () => {
    const { queue } = setUp();
    const running = queue.begin([CARD], VERIFYING);
    const waiting = queue.begin([SERVICE], VERIFYING);
    const third = queue.begin(['alice.third'], VERIFYING);
    const { promise: runningHangs, resolve: finishRunning } = Promise.withResolvers<void>();
    const order: string[] = [];
    const runningSwap = queue.swap(running.id, async () => {
      await runningHangs;
      order.push('第一个完');
    });
    const waitingSwap = queue.swap(waiting.id, async () => {
      order.push('不该换');
    });
    const thirdSwap = queue.swap(third.id, async () => {
      order.push('第三个');
    });
    await settle();
    expect(() => queue.cancel(running.id)).toThrow(expect.objectContaining({ code: 'CONFLICT' }));
    queue.cancel(waiting.id);
    await expect(waitingSwap).rejects.toMatchObject({ code: 'CANCELED' });
    await settle();
    expect(order).toEqual([]);
    expect(queue.holdForAppSwap()).toBe('busy');
    finishRunning();
    await Promise.all([runningSwap, thirdSwap]);
    expect(order).toEqual(['第一个完', '第三个']);
  });

  test('下载中、等确认时取消：做操作的一方从 signal 知道；cancelFor 取消这个插件别的操作、不动自己的', () => {
    const { queue } = setUp();
    const download = queue.begin([CARD], { kind: 'downloading', progress: 0 });
    queue.cancel(download.id);
    expect(download.signal.aborted).toBe(true);
    const card = queue.begin([SERVICE], { kind: 'awaiting-confirm', cardId: 'c' });
    const uninstall = queue.begin(['alice.other'], VERIFYING);
    queue.cancelFor(SERVICE, uninstall.id);
    queue.cancelFor('alice.other', uninstall.id);
    expect(card.signal.aborted).toBe(true);
    expect(uninstall.signal.aborted).toBe(false);
  });

  test('软件换包前关上：关着时确认了，换上等到 release 才发生；等着时算关着（列表出「软件正在更新」）', async () => {
    const { queue } = setUp();
    const changes: boolean[] = [];
    queue.onChange(() => changes.push(queue.isHeld()));
    expect(queue.holdForAppSwap()).toBe('held');
    expect(queue.isHeld()).toBe(true);
    const operation = queue.begin([CARD], VERIFYING);
    let isSwapped = false;
    const swapped = queue.swap(operation.id, async () => {
      isSwapped = true;
    });
    await settle();
    expect(isSwapped).toBe(false);
    expect(queue.operationOf(CARD)?.step).toEqual({ kind: 'queued' });
    queue.release();
    await swapped;
    expect(isSwapped).toBe(true);
    expect(queue.isHeld()).toBe(false);
    expect(changes).toContain(true);
    expect(changes.at(-1)).toBe(false);
  });

  test('关着 2 分钟没人打开就自己打开，等着的换上接着走；没到 2 分钟照样等着', async () => {
    const { queue, timers } = setUp();
    queue.holdForAppSwap();
    const operation = queue.begin([CARD], VERIFYING);
    let isSwapped = false;
    const swapped = queue.swap(operation.id, async () => {
      isSwapped = true;
    });
    timers.advance(HOLD_LIMIT_MS - 1);
    await settle();
    expect(isSwapped).toBe(false);
    timers.advance(1);
    await swapped;
    expect(isSwapped).toBe(true);
    expect(queue.isHeld()).toBe(false);
    expect(timers.pendingCount()).toBe(0);
  });
});

describe('下载进度的通知（需求 0262）', () => {
  test('同一步里进度比上次通知多 1% 以上、或隔了 250 毫秒才通知；下完马上通知；步子照样记最新的', () => {
    const { timers, queue } = setUp();
    const operation = queue.begin([CARD], { kind: 'downloading', progress: 0 });
    let notices = 0;
    queue.onChange(() => {
      notices += 1;
    });
    const BLOCKS = 1000;
    for (let block = 1; block < BLOCKS; block += 1) {
      queue.advance(operation.id, { kind: 'downloading', progress: block / BLOCKS });
    }
    expect(notices).toBeLessThanOrEqual(101);
    expect(notices).toBeGreaterThan(0);
    expect(queue.operationOf(CARD)?.step).toEqual({ kind: 'downloading', progress: 0.999 });
    const before = notices;
    queue.advance(operation.id, { kind: 'downloading', progress: 0.9991 });
    expect(notices).toBe(before);
    timers.advance(250);
    queue.advance(operation.id, { kind: 'downloading', progress: 0.9992 });
    expect(notices).toBe(before + 1);
    queue.advance(operation.id, { kind: 'downloading', progress: 1 });
    expect(notices).toBe(before + 2);
    queue.advance(operation.id, VERIFYING);
    expect(notices).toBe(before + 3);
  });
});

describe('host 停的时候（需求 0262）', () => {
  test('取消还没换上的、等正在换的那一次做完、清掉自开的计时；之后不再开新操作', async () => {
    const { timers, queue } = setUp();
    const swapping = queue.begin([SERVICE], VERIFYING);
    const finishSwap = Promise.withResolvers<string>();
    const swapped = queue.swap(swapping.id, () => finishSwap.promise);
    await settle();
    const downloading = queue.begin([CARD], { kind: 'downloading', progress: 0.5 });
    expect(queue.holdForAppSwap()).toBe('busy');
    const stopped = queue.stop();
    let isStopped = false;
    void stopped.then(() => {
      isStopped = true;
    });
    await settle();
    expect(downloading.signal.aborted).toBe(true);
    expect(swapping.signal.aborted).toBe(false);
    expect(isStopped).toBe(false);
    finishSwap.resolve('换好了');
    await expect(swapped).resolves.toBe('换好了');
    await stopped;
    expect(timers.pendingCount()).toBe(0);
    expect(() => queue.begin(['tester.later'], VERIFYING)).toThrow(
      expect.objectContaining({ code: 'UNAVAILABLE' }),
    );
  });

  test('停了以后（或者已经取消的操作）再要换上：回 CANCELED、不跑，installed.json 不会被改', async () => {
    const { queue } = setUp();
    const operation = queue.begin([CARD], VERIFYING);
    await queue.stop();
    const swap = vi.fn<() => Promise<void>>(async () => undefined);
    await expect(queue.swap(operation.id, swap)).rejects.toMatchObject({ code: 'CANCELED' });
    expect(swap).not.toHaveBeenCalled();
  });

  test('关着等打开的时候停：排着的换上取消，自开的计时清掉', async () => {
    const { timers, queue } = setUp();
    expect(queue.holdForAppSwap()).toBe('held');
    const waiting = queue.begin([CARD], VERIFYING);
    const swap = vi.fn<() => Promise<void>>(async () => undefined);
    const queued = queue.swap(waiting.id, swap);
    await queue.stop();
    await expect(queued).rejects.toMatchObject({ code: 'CANCELED' });
    expect(swap).not.toHaveBeenCalled();
    expect(timers.pendingCount()).toBe(0);
  });
});
