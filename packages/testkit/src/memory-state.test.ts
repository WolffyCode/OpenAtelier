import { defineState, RemoteError, z } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import { createMemoryState } from './memory-state.ts';

const recents = defineState({
  name: 'recents',
  version: 1,
  schema: z.array(z.string()).max(2).default([]),
});
const size = defineState({
  name: 'size',
  version: 1,
  schema: z.object({ width: z.number() }).default({ width: 640 }),
});

describe('内存版的插件状态', () => {
  test('没存过给默认值；改了以后 get 是新值，值没变时每次是同一个冻结的对象', async () => {
    const state = createMemoryState();
    expect(state.get(size)).toEqual({ width: 640 });
    await state.update(recents, (current) => [...current, '/a']);
    const first = state.get(recents);
    expect(first).toEqual(['/a']);
    expect(state.get(recents)).toBe(first);
    expect(Object.isFrozen(first)).toBe(true);
    expect(state.get(size)).toEqual({ width: 640 });
  });

  test('新值不合声明回 INVALID_INPUT，原来的值不变', async () => {
    const state = createMemoryState();
    await state.update(recents, () => ['/a']);
    const rejected = state.update(recents, () => ['/a', '/b', '/c']);
    await expect(rejected).rejects.toBeInstanceOf(RemoteError);
    await expect(rejected).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    expect(state.get(recents)).toEqual(['/a']);
  });

  test('值变了才通知 watch 的；取消以后不再通知', async () => {
    const state = createMemoryState();
    const seen: string[][] = [];
    const stop = state.watch(recents, () => seen.push([...state.get(recents)]));
    await state.update(recents, () => ['/a']);
    await state.update(recents, () => ['/a']);
    state.write(recents, ['/b']);
    stop();
    await state.update(recents, () => ['/c']);
    expect(seen).toEqual([['/a'], ['/b']]);
  });

  test('failNextUpdate 只让下一次 update 失败，什么都不改', async () => {
    const state = createMemoryState();
    const offline = new RemoteError({ code: 'UNAVAILABLE', message: '没连上' });
    state.failNextUpdate(offline);
    await expect(state.update(recents, () => ['/a'])).rejects.toBe(offline);
    expect(state.get(recents)).toEqual([]);
    await state.update(recents, () => ['/a']);
    expect(state.get(recents)).toEqual(['/a']);
  });
});
