import type { EditLock } from '@openatelier/client-core';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { createWebLock } from './web-lock.ts';

const createdLocks = new Set<EditLock>();
const lockErrors: unknown[] = [];
let lockCount = 0;

// 每个用例一把自己的锁，用例之间互不影响
function newLockName(label: string): string {
  lockCount += 1;
  return `openatelier-lock-test-${label}-${lockCount}-${Date.now()}`;
}

// 同一个页面里抢同一把锁的两个实例，跟两个标签页一样互斥
function lockOf(name: string): EditLock {
  const lock = createWebLock({ name, onError: (error) => lockErrors.push(error) });
  createdLocks.add(lock);
  return lock;
}

/** 浏览器那边这把锁此刻有几个拿着的、几个排队的：不信被测对象自己的汇报。 */
async function lockState(name: string): Promise<{ held: number; pending: number }> {
  const { held = [], pending = [] } = await navigator.locks.query();
  return {
    held: held.filter((lock) => lock.name === name).length,
    pending: pending.filter((lock) => lock.name === name).length,
  };
}

async function expectLockState(name: string, expected: { held: number; pending: number }) {
  await vi.waitFor(async () => expect(await lockState(name)).toEqual(expected));
}

afterEach(() => {
  createdLocks.forEach((lock) => lock.release());
  createdLocks.clear();
  // 被抢走、被取消都不算出错，这些用例里 onError 一次都不该被调
  const unexpectedErrors = lockErrors.splice(0);
  if (unexpectedErrors.length > 0) {
    throw new Error('编辑锁调了 onError', { cause: unexpectedErrors });
  }
});

describe('Web Locks 编辑锁', () => {
  test('if-available：锁空着就拿到；别人拿着时马上返回 false、不排队；放掉以后又拿得到', async () => {
    const name = newLockName('if-available');
    const first = lockOf(name);
    const second = lockOf(name);
    await expect(first.acquire('if-available')).resolves.toBe(true);
    await expect(second.acquire('if-available')).resolves.toBe(false);
    expect(await lockState(name)).toEqual({ held: 1, pending: 0 });
    first.release();
    await expectLockState(name, { held: 0, pending: 0 });
    await expect(second.acquire('if-available')).resolves.toBe(true);
    expect(await lockState(name)).toEqual({ held: 1, pending: 0 });
  });

  test('已经拿着锁时再 acquire 直接返回 true，不另外排一个请求', async () => {
    const name = newLockName('already-held');
    const lock = lockOf(name);
    await expect(lock.acquire('if-available')).resolves.toBe(true);
    await expect(lock.acquire('wait')).resolves.toBe(true);
    expect(await lockState(name)).toEqual({ held: 1, pending: 0 });
  });

  test('wait：别人拿着时排队等，对方放掉以后拿到', async () => {
    const name = newLockName('wait');
    const holder = lockOf(name);
    const waiter = lockOf(name);
    await holder.acquire('if-available');
    let isSettled = false;
    const waiting = waiter.acquire('wait').then((isAcquired) => {
      isSettled = true;
      return isAcquired;
    });
    await expectLockState(name, { held: 1, pending: 1 });
    expect(isSettled).toBe(false);
    holder.release();
    await expect(waiting).resolves.toBe(true);
    expect(await lockState(name)).toEqual({ held: 1, pending: 0 });
  });

  test('steal：从别人手里抢过来；原来那个收到 onLost，之后不再当自己拿着', async () => {
    const name = newLockName('steal');
    const first = lockOf(name);
    const thief = lockOf(name);
    await first.acquire('if-available');
    const onLost = vi.fn<() => void>();
    const onLostUnsubscribed = vi.fn<() => void>();
    first.onLost(onLost);
    const stopListening = first.onLost(onLostUnsubscribed);
    stopListening();
    await expect(thief.acquire('steal')).resolves.toBe(true);
    await vi.waitFor(() => expect(onLost).toHaveBeenCalledOnce());
    expect(onLostUnsubscribed).not.toHaveBeenCalled();
    expect(await lockState(name)).toEqual({ held: 1, pending: 0 });
    await expect(first.acquire('if-available')).resolves.toBe(false);
  });

  test('新的一次 acquire 取消还在排队的 wait：排队的那次返回 false，请求真的撤掉了', async () => {
    const name = newLockName('acquire-cancels-wait');
    const holder = lockOf(name);
    const waiter = lockOf(name);
    await holder.acquire('if-available');
    const waiting = waiter.acquire('wait');
    await expectLockState(name, { held: 1, pending: 1 });
    const retry = waiter.acquire('if-available');
    await expect(waiting).resolves.toBe(false);
    await expect(retry).resolves.toBe(false);
    await expectLockState(name, { held: 1, pending: 0 });
  });

  test('release 取消还在排队的 wait：排队的那次返回 false，对方放掉以后也不会拿到', async () => {
    const name = newLockName('release-cancels-wait');
    const holder = lockOf(name);
    const waiter = lockOf(name);
    await holder.acquire('if-available');
    const waiting = waiter.acquire('wait');
    await expectLockState(name, { held: 1, pending: 1 });
    waiter.release();
    await expect(waiting).resolves.toBe(false);
    holder.release();
    await expectLockState(name, { held: 0, pending: 0 });
  });
});
