import { expect, test } from 'vitest';
import { createManualScheduler } from '../storage/memory-platform.ts';
import { PendingRequests } from './pending-requests.ts';

test('排着的请求最多等 60 秒，超时回 UNAVAILABLE，之后连上也不再发', async () => {
  const scheduler = createManualScheduler();
  const sent: unknown[] = [];
  const requests = new PendingRequests({
    send: (frame) => sent.push(frame) > 0,
    nextId: () => 'r1',
    afterDelay: (delayMs, callback) => scheduler.afterDelay(delayMs, callback),
    describeHost: () => 'host a',
  });
  const queued = requests.enqueue('agents.get', {});
  scheduler.advance(59_999);
  scheduler.advance(1);
  await expect(queued).rejects.toMatchObject({
    code: 'UNAVAILABLE',
    message: '等了 60 秒还没连上 host a',
  });
  requests.flush();
  expect(sent).toEqual([]);
});
