import { DARK_THEME_ID, LIGHT_THEME_ID, THEME_COLOR_NAMES } from '@openatelier/sdk';
import { describe, expect, test, vi } from 'vitest';
import { createMemoryConfig } from './memory-config.ts';
import { createTestAppearance, createTestTheme } from './test-appearance.ts';

describe('测试用的主题和外观（需求 0104）', () => {
  test('测试主题过 defineTheme；每个令牌颜色都不一样，id 不同的两套也不一样', () => {
    const paper = createTestTheme('alice.themes/paper', 'light');
    const values = new Set(Object.values(paper.colors));
    expect(values.size).toBe(THEME_COLOR_NAMES.length);
    const ink = createTestTheme('alice.themes/ink', 'light');
    expect(ink.colors.island).not.toBe(paper.colors.island);
  });

  test('没给主题时登记外壳自带的两套', () => {
    const { themes } = createTestAppearance({ config: createMemoryConfig() });
    expect(themes.list().map(({ id, kind }) => ({ id, kind }))).toEqual([
      { id: DARK_THEME_ID, kind: 'dark' },
      { id: LIGHT_THEME_ID, kind: 'light' },
    ]);
  });

  test('外观读给的配置；系统换了深浅，跟随系统的跟着换', () => {
    const config = createMemoryConfig();
    const { appearance, setSystemKind } = createTestAppearance({ config, systemKind: 'light' });
    expect(appearance.current()).toMatchObject({ systemKind: 'light', isSystem: false });
    expect(appearance.current().theme.id).toBe(DARK_THEME_ID);
    const listener = vi.fn<() => void>();
    appearance.watch(listener);
    config.write('appearance', { theme: 'system' });
    expect(appearance.current().theme.id).toBe(LIGHT_THEME_ID);
    setSystemKind('dark');
    expect(appearance.current()).toMatchObject({ systemKind: 'dark', isSystem: true });
    expect(appearance.current().theme.id).toBe(DARK_THEME_ID);
    expect(listener).toHaveBeenCalledTimes(2);
  });
});
