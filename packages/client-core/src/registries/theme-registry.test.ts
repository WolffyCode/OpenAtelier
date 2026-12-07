import { DARK_THEME_ID, LIGHT_THEME_ID, type Context } from '@openatelier/sdk';
import { Context as RootContext } from 'cordis';
import { describe, expect, test, vi } from 'vitest';
import { darkTheme } from '../appearance/themes/dark.ts';
import { lightTheme } from '../appearance/themes/light.ts';
import { PluginRoster } from '../plugins/plugin-roster.ts';
import { ThemeRegistryService } from './theme-registry.ts';

describe('主题登记表 ctx.themes（需求 0103）', () => {
  test('按 id 排、按 id 找；同一个 id 登记两次报错', () => {
    const themes = new ThemeRegistryService(new RootContext(), new PluginRoster());
    themes.register(lightTheme);
    themes.register(darkTheme);
    expect(themes.list().map((theme) => theme.id)).toEqual([DARK_THEME_ID, LIGHT_THEME_ID]);
    expect(themes.list()).toBe(themes.list());
    expect(themes.get(LIGHT_THEME_ID)).toBe(lightTheme);
    expect(() => themes.register(lightTheme)).toThrow('已经登记过了');
  });

  test('登记跟着插件走：卸掉时自动撤掉，并通知订阅者', async () => {
    const root = new RootContext();
    const themes = new ThemeRegistryService(root, new PluginRoster());
    const listener = vi.fn<() => void>();
    themes.subscribe(listener);
    const dispose = await new Promise<() => Promise<void>>((resolve) => {
      const fiber = root.plugin({
        name: 'alice.themes',
        inject: ['themes'],
        apply(ctx: Context) {
          ctx.themes.register({ ...lightTheme, id: 'alice.themes/paper' });
          resolve(() => fiber.dispose());
        },
      });
    });
    expect(themes.get('alice.themes/paper')).toBeDefined();
    await dispose();
    expect(themes.get('alice.themes/paper')).toBeUndefined();
    expect(listener).toHaveBeenCalledTimes(2);
  });
});
