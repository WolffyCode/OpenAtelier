import { RemoteError } from '@openatelier/sdk';
import { createMemoryState } from '@openatelier/testkit';
import { describe, expect, test, vi } from 'vitest';
import {
  lastDirectories,
  pickerPreferences,
  RECENT_DIRECTORY_LIMIT,
  recentDirectories,
} from '../../shared/index.ts';
import { createPickerMemory } from './picker-memory.ts';
import { hostId, otherHostId } from './picker-testing.ts';

function memoryOn(state = createMemoryState()) {
  const warn = vi.fn<(message: string, error: unknown) => void>();
  return { memory: createPickerMemory({ state, warn }), state, warn };
}

// 写是发出去不等的：内存版的状态在同一个微任务里就写好了
async function written(): Promise<void> {
  await Promise.resolve();
}

describe('选择器的记忆存在插件状态里', () => {
  test('停在哪按电脑和用法分开记，写进 last-directories', async () => {
    const { memory, state } = memoryOn();
    memory.rememberDirectory({ hostId, rememberKey: 'tree' }, '/data/a');
    memory.rememberDirectory({ hostId: otherHostId, rememberKey: 'tree' }, '/data/b');
    memory.rememberDirectory({ hostId, rememberKey: 'skills' }, '/data/c');
    await written();
    expect(state.get(lastDirectories)).toEqual({
      [hostId]: { tree: '/data/a', skills: '/data/c' },
      [otherHostId]: { tree: '/data/b' },
    });
    expect(memory.lastDirectory({ hostId, rememberKey: 'tree' })).toBe('/data/a');
    expect(memory.lastDirectory({ hostId, rememberKey: 'attach' })).toBeUndefined();
  });

  test('最近选过的：最近的在前，同一个目录只留最新那次，每台电脑最多留几个', async () => {
    const { memory, state } = memoryOn();
    const total = RECENT_DIRECTORY_LIMIT + 1;
    for (let index = 0; index < total; index += 1) {
      memory.rememberRecent(hostId, { path: `/data/${String(index)}`, name: String(index) });
      await written();
    }
    memory.rememberRecent(hostId, { path: '/data/3', name: '3' });
    await written();
    const paths = memory.recentDirectories(hostId).map((recent) => recent.path);
    expect(paths).toEqual(['/data/3', '/data/5', '/data/4', '/data/2', '/data/1']);
    expect(state.get(recentDirectories)[hostId]).toHaveLength(RECENT_DIRECTORY_LIMIT);
    expect(memory.recentDirectories(otherHostId)).toEqual([]);
  });

  test('看法改哪项记哪项，别的照旧', async () => {
    const { memory, state } = memoryOn();
    expect(memory.preferences()).toEqual({
      view: 'list',
      order: { by: 'name', dir: 'asc' },
      shouldShowHidden: false,
      size: null,
    });
    memory.updatePreferences({ view: 'icons' });
    await written();
    memory.updatePreferences({ size: { width: 0.6, height: 0.55 } });
    await written();
    expect(state.get(pickerPreferences)).toEqual({
      view: 'icons',
      order: { by: 'name', dir: 'asc' },
      shouldShowHidden: false,
      size: { width: 0.6, height: 0.55 },
    });
  });

  test('写不进去（本机后台没连上）只记一条警告，不往外抛', async () => {
    const { memory, state, warn } = memoryOn();
    const offline = new RemoteError({ code: 'UNAVAILABLE', message: '本机的后台没连上' });
    state.failNextUpdate(offline);
    memory.rememberDirectory({ hostId, rememberKey: 'tree' }, '/data/a');
    await vi.waitFor(() => expect(warn).toHaveBeenCalledWith(expect.any(String), offline));
    expect(memory.lastDirectory({ hostId, rememberKey: 'tree' })).toBeUndefined();
  });

  test('最近选过的、看法变了就通知；停在哪变了不通知', async () => {
    const { memory, state } = memoryOn();
    const listener = vi.fn<() => void>();
    memory.watch(listener);
    state.write(lastDirectories, { [hostId]: { tree: '/data/a' } });
    expect(listener).not.toHaveBeenCalled();
    state.write(recentDirectories, { [hostId]: [{ path: '/data/a', name: 'a' }] });
    state.write(pickerPreferences, { ...memory.preferences(), view: 'columns' });
    expect(listener).toHaveBeenCalledTimes(2);
  });
});
