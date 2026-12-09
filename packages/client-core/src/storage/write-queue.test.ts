import { describe, expect, test, vi } from 'vitest';
import { canvasIdSchema } from '../ids.ts';
import { createManualScheduler, createMemoryStorageHub } from './memory-platform.ts';
import type { WorkbenchStorage } from './platform.ts';
import { EMPTY_BATCH, type CanvasRecord, type WriteBatch } from './records.ts';
import {
  FAILURES_BEFORE_PROBLEM,
  RETRY_DELAYS_MS,
  WriteQueue,
  type SaveProblem,
} from './write-queue.ts';

const EPOCH = 1;
const TICKS = 20;
const LONGEST_RETRY_MS = Math.max(...RETRY_DELAYS_MS);

// 内存存储的写都在微任务里完成：多等几轮就都落定了
async function settle(): Promise<void> {
  for (let tick = 0; tick < TICKS; tick += 1) {
    await Promise.resolve();
  }
}

function canvasBatch(name: string): WriteBatch {
  const record: CanvasRecord = {
    id: canvasIdSchema.parse(`canvas_${name}`),
    name,
    icon: 'code',
    camera: { x: 0, y: 0, zoom: 1 },
    cards: [],
    groupCards: {},
  };
  return { ...EMPTY_BATCH, putCanvases: [record] };
}

function setUp() {
  const hub = createMemoryStorageHub();
  hub.seed({ meta: { activeCanvasId: null, canvasOrder: [], editorEpoch: EPOCH } });
  const opening = hub.connect();
  if (opening.status !== 'ready') {
    throw new Error('内存存储没打开');
  }
  const storage: WorkbenchStorage = opening.storage;
  const scheduler = createManualScheduler();
  const problems: (SaveProblem | null)[] = [];
  const onEditorLost = vi.fn<() => void>();
  const reopen = vi.spyOn(storage, 'reopen');
  const queue = new WriteQueue({
    storage,
    scheduler,
    epoch: EPOCH,
    onProblem: (problem) => problems.push(problem),
    onEditorLost,
    logError: () => undefined,
  });
  const storedNames = () => hub.read().canvases.map((entry) => entry.key);
  return { hub, storage, scheduler, problems, onEditorLost, reopen, queue, storedNames };
}

describe('写入队列', () => {
  test('同一轮里加的几批并进同一个事务写进去，写完才调等着的回调', async () => {
    const { storage, queue, storedNames } = setUp();
    const write = vi.spyOn(storage, 'write');
    const saved = vi.fn<() => void>();
    queue.enqueue(canvasBatch('a'));
    queue.enqueue(canvasBatch('b'));
    queue.afterSaved(saved);
    expect(queue.hasUnsaved).toBe(true);
    expect(saved).not.toHaveBeenCalled();
    await settle();
    expect(storedNames()).toEqual(['canvas_a', 'canvas_b']);
    expect(saved).toHaveBeenCalledOnce();
    expect(queue.hasUnsaved).toBe(false);
    expect(write).toHaveBeenCalledOnce();
  });

  test('写失败退避重试，重试前先重新打开连接；连续失败几次才提示，好了以后提示消失、暂存清掉', async () => {
    const { hub, storage, scheduler, problems, reopen, queue, storedNames } = setUp();
    hub.failWrites('failed', FAILURES_BEFORE_PROBLEM);
    queue.enqueue(canvasBatch('a'));
    await settle();
    expect(problems).toEqual([]);
    for (const delayMs of RETRY_DELAYS_MS) {
      scheduler.advance(delayMs);
      await settle();
    }
    expect(reopen).toHaveBeenCalledTimes(FAILURES_BEFORE_PROBLEM);
    expect(problems).toEqual(['failed', null]);
    expect(storedNames()).toEqual(['canvas_a']);
    expect(storage.readStash()).toBeUndefined();
  });

  test('提示了「改动没能保存」以后，没写进去的改动都暂存起来，后来加的也算', async () => {
    const { hub, storage, queue } = setUp();
    hub.failWrites('connection-lost', 1);
    queue.enqueue(canvasBatch('a'));
    await settle();
    expect(storage.readStash()?.batch.putCanvases.map((record) => record.name)).toEqual(['a']);
    queue.enqueue(canvasBatch('b'));
    expect(storage.readStash()?.batch.putCanvases.map((record) => record.name)).toEqual(['a', 'b']);
    expect(storage.readStash()?.epoch).toBe(EPOCH);
  });

  test('连接丢了、空间满了马上提示，空间满了单独说', async () => {
    const lost = setUp();
    lost.hub.failWrites('connection-lost', 1);
    lost.queue.enqueue(canvasBatch('a'));
    await settle();
    expect(lost.problems).toEqual(['failed']);
    const full = setUp();
    full.hub.failWrites('quota', 1);
    full.queue.enqueue(canvasBatch('a'));
    await settle();
    expect(full.problems).toEqual(['quota']);
  });

  test('写入权编号对不上：队列停下，没写的改动丢掉，通知接管，之后加的也不写', async () => {
    const { hub, scheduler, onEditorLost, queue, storedNames } = setUp();
    hub.seed({ meta: { activeCanvasId: null, canvasOrder: [], editorEpoch: EPOCH + 1 } });
    const saved = vi.fn<() => void>();
    queue.enqueue(canvasBatch('a'));
    queue.afterSaved(saved);
    await settle();
    expect(onEditorLost).toHaveBeenCalledOnce();
    expect(saved).toHaveBeenCalledOnce();
    queue.enqueue(canvasBatch('b'));
    scheduler.advance(LONGEST_RETRY_MS);
    await settle();
    expect(storedNames()).toEqual([]);
  });

  test('马上冲刷不等退避：Promise 在都写进去以后结束', async () => {
    const { hub, queue, storedNames } = setUp();
    hub.failWrites('failed', 1);
    queue.enqueue(canvasBatch('a'));
    await settle();
    expect(storedNames()).toEqual([]);
    await queue.flushNow();
    expect(storedNames()).toEqual(['canvas_a']);
  });
});
