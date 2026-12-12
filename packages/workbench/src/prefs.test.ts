// 同步读的本机偏好（需求 0264）：工作台起来时一次读好一个主人的，同步可读；写回按主人分键；读不出来的当没有
import { afterEach, describe, expect, test, vi } from 'vitest';
import { prefKeyOf, readPrefs } from './prefs.ts';

const OWNER = 'openatelier.test-owner';

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

describe('本机偏好', () => {
  test('一次读好这个主人的，同步可读；别的主人的不读', () => {
    localStorage.setItem(prefKeyOf(OWNER, 'placement'), JSON.stringify({ edge: 'left' }));
    localStorage.setItem(prefKeyOf('openatelier.other', 'placement'), JSON.stringify(1));
    const prefs = readPrefs(OWNER, () => undefined);
    expect(prefs.initial).toEqual({ placement: { edge: 'left' } });
  });

  test('写回按主人分键；读好的那份是起来那一刻的，不跟着变', () => {
    const prefs = readPrefs(OWNER, () => undefined);
    prefs.set('shown', false);
    expect(localStorage.getItem(prefKeyOf(OWNER, 'shown'))).toBe('false');
    expect(prefs.initial).toEqual({});
    expect(readPrefs(OWNER, () => undefined).initial).toEqual({ shown: false });
  });

  test('不是合法 JSON 的当没有、记一条；别的照读', () => {
    localStorage.setItem(prefKeyOf(OWNER, 'broken'), '{');
    localStorage.setItem(prefKeyOf(OWNER, 'fine'), '1');
    const report = vi.fn<(message: string, error: unknown) => void>();
    expect(readPrefs(OWNER, report).initial).toEqual({ fine: 1 });
    expect(report).toHaveBeenCalledOnce();
  });

  test('写不进去：记一条，不往上抛', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('存满了');
    });
    const report = vi.fn<(message: string, error: unknown) => void>();
    readPrefs(OWNER, report).set('shown', true);
    expect(report).toHaveBeenCalledOnce();
  });
});
