import { expect, test } from 'vitest';
import type { HostTimers } from '../timers.ts';
import { SocketLease } from './socket-lease.ts';

const LEASE_MS = 45_000;

function clockAt(start: number): HostTimers & { set(time: number): void } {
  let current = start;
  return {
    now: () => current,
    schedule: () => () => undefined,
    set(time) {
      current = time;
    },
  };
}

test('照内部引擎：ping 时领 45 秒租约，之后的帧续租；没领过的续不了、也不会到期', () => {
  const clock = clockAt(0);
  const lease = new SocketLease<object>(clock);
  const pinged = {};
  const silent = {};
  lease.renew(silent);
  lease.claim(pinged);
  clock.set(LEASE_MS - 1);
  expect(lease.listExpired()).toEqual([]);
  lease.renew(pinged);
  clock.set(2 * LEASE_MS - 1);
  expect(lease.listExpired()).toEqual([pinged]);
  lease.release(pinged);
  expect(lease.listExpired()).toEqual([]);
});
