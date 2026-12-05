import { createCancellation } from '@openatelier/sdk';
import { expect, test } from 'vitest';
import { createManualScheduler } from '../storage/memory-platform.ts';
import { PendingRequests } from './pending-requests.ts';

function setUp() {
  const scheduler = createManualScheduler();
  const sent: unknown[] = [];
  let counter = 0;
  const requests = new PendingRequests({
    send: (frame) => sent.push(frame) > 0,
    nextId: () => {
      counter += 1;
      return `r${counter}`;
    },
    afterDelay: (delayMs, callback) => scheduler.afterDelay(delayMs, callback),
    describeHost: () => 'host a',
  });
  return { scheduler, sent, requests };
}

test('排着的请求最多等 60 秒，超时回 UNAVAILABLE，之后连上也不再发', async () => {
  const { scheduler, sent, requests } = setUp();
  const queued = requests.enqueue({ method: 'agents.get', input: {} });
  scheduler.advance(59_999);
  scheduler.advance(1);
  await expect(queued).rejects.toMatchObject({
    code: 'UNAVAILABLE',
    message: '等了 60 秒还没连上 host a',
  });
  requests.flush();
  expect(sent).toEqual([]);
});

test('发出去以后取消：马上回 CANCELED，发一个 cancel 帧，之后来的回复不理', async () => {
  const { sent, requests } = setUp();
  const { signal, cancel } = createCancellation();
  const pending = requests.send({ method: 'fs.list', input: { path: '/' }, signal });

  cancel();

  await expect(pending).rejects.toMatchObject({ code: 'CANCELED' });
  expect(sent).toEqual([
    { t: 'req', id: 'r1', method: 'fs.list', input: { path: '/' } },
    { t: 'cancel', id: 'r1' },
  ]);
  requests.settle({ t: 'res', id: 'r1', result: { ok: true, output: {} } });
});

test('排着的时候取消：撤掉，连上以后也不发', async () => {
  const { sent, requests } = setUp();
  const { signal, cancel } = createCancellation();
  const queued = requests.enqueue({ method: 'fs.list', input: {}, signal });

  cancel();
  requests.flush();

  await expect(queued).rejects.toMatchObject({ code: 'CANCELED' });
  expect(sent).toEqual([]);
});

test('已经取消了的信号：不发，直接回 CANCELED', async () => {
  const { sent, requests } = setUp();
  const { signal, cancel } = createCancellation();
  cancel();

  await expect(requests.send({ method: 'fs.list', input: {}, signal })).rejects.toMatchObject({
    code: 'CANCELED',
  });
  await expect(requests.enqueue({ method: 'fs.list', input: {}, signal })).rejects.toMatchObject({
    code: 'CANCELED',
  });
  expect(sent).toEqual([]);
});

test('有了结果以后再取消：什么都不发，结果照常', async () => {
  const { sent, requests } = setUp();
  const { signal, cancel } = createCancellation();
  const pending = requests.send({ method: 'fs.stat', input: {}, signal });
  requests.settle({ t: 'res', id: 'r1', result: { ok: true, output: { name: 'a' } } });

  cancel();

  await expect(pending).resolves.toEqual({ name: 'a' });
  expect(sent).toHaveLength(1);
});
