import { expect, test } from 'vitest';
import { createCancellation } from './cancellation.ts';

test('取消时通知每个还在听的监听者一次；退订的不通知；取消以后再监听马上调', () => {
  const { signal, cancel } = createCancellation();
  const calls: string[] = [];
  signal.onCancel(() => calls.push('a'));
  const stop = signal.onCancel(() => calls.push('b'));
  stop();
  expect(signal.isCancelled).toBe(false);

  cancel();
  cancel();
  signal.onCancel(() => calls.push('late'));

  expect(signal.isCancelled).toBe(true);
  expect(calls).toEqual(['a', 'late']);
});
