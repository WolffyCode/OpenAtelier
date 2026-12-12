import { expect, test } from 'vitest';
import { windowIdOf } from './window-id.ts';

function memoryStorage(): Pick<Storage, 'getItem' | 'setItem'> {
  const items = new Map<string, string>();
  return {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => {
      items.set(key, value);
    },
  };
}

test('整页重载（同一份 sessionStorage）还是同一个窗口；新开的窗口换一个（需求 0265）', () => {
  const thisWindow = memoryStorage();
  const first = windowIdOf(thisWindow);
  expect(windowIdOf(thisWindow)).toBe(first);
  expect(windowIdOf(memoryStorage())).not.toBe(first);
});
