import { resolveConfig, type ConfigItems } from '@openatelier/config';
import {
  appearanceConfig,
  DARK_THEME_ID,
  LIGHT_THEME_ID,
  type ConfigStore,
  type Context,
  type ThemeKind,
} from '@openatelier/sdk';
import { Context as RootContext } from 'cordis';
import { describe, expect, test, vi } from 'vitest';
import { PluginRoster } from '../plugins/plugin-roster.ts';
import { ThemeRegistryService } from '../registries/theme-registry.ts';
import { AppearanceRuntimeService, type ColorSchemeSource } from './appearance-service.ts';
import { BUILT_IN_THEMES } from './built-in-themes.ts';
import { lightTheme } from './themes/light.ts';

function fakeColorScheme(initial: ThemeKind) {
  let kind = initial;
  const listeners = new Set<() => void>();
  const source: ColorSchemeSource = {
    current: () => kind,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const change = (next: ThemeKind): void => {
    kind = next;
    listeners.forEach((listener) => listener());
  };
  return { source, change };
}

/** 只有外观这一类的配置：`write` 跟手改了文件一样整个换掉。 */
function fakeConfig() {
  let values: ConfigItems = {};
  const listeners = new Set<() => void>();
  const write = (next: ConfigItems): void => {
    values = next;
    listeners.forEach((listener) => listener());
  };
  const store: ConfigStore = {
    get: (config) => resolveConfig(config, values),
    problems: () => [],
    watch: (_config, listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    update: async (_config, changes) => {
      const next = { ...values };
      for (const change of changes) {
        if (change.op === 'set') {
          next[change.path.join('.')] = change.value;
        }
      }
      write(next);
    },
    forHost: () => {
      throw new Error('外观是设备范围的配置，这里不读主机范围的');
    },
  };
  return { store, write };
}

function setUp(systemKind: ThemeKind = 'dark') {
  const root = new RootContext();
  const themes = new ThemeRegistryService(root, new PluginRoster());
  BUILT_IN_THEMES.forEach((theme) => themes.register(theme));
  const config = fakeConfig();
  const colorScheme = fakeColorScheme(systemKind);
  const appearance = new AppearanceRuntimeService(root, {
    config: config.store,
    themes,
    colorScheme: colorScheme.source,
  });
  const listener = vi.fn<() => void>();
  appearance.watch(listener);
  return { root, themes, config, colorScheme, appearance, listener };
}

function installThemePlugin(root: RootContext, id: string) {
  return new Promise<{ dispose: () => Promise<void> }>((resolve) => {
    const fiber = root.plugin({
      name: 'alice.themes',
      inject: ['themes'],
      apply(ctx: Context) {
        ctx.themes.register({ ...lightTheme, id });
        resolve({ dispose: () => fiber.dispose() });
      },
    });
  });
}

describe('ctx.appearance（需求 0103）', () => {
  test('配置变了重算、通知；算出来一样就不通知', async () => {
    const { config, appearance, listener } = setUp();
    expect(appearance.current().theme.id).toBe(DARK_THEME_ID);
    await config.store.update(appearanceConfig, [
      { op: 'set', path: ['theme'], value: LIGHT_THEME_ID },
    ]);
    expect(appearance.current().theme.id).toBe(LIGHT_THEME_ID);
    expect(listener).toHaveBeenCalledTimes(1);
    const before = appearance.current();
    config.write({ theme: LIGHT_THEME_ID });
    expect(appearance.current()).toBe(before);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  test('跟随系统：系统切深浅时跟着换', () => {
    const { config, colorScheme, appearance, listener } = setUp('light');
    config.write({ theme: 'system' });
    expect(appearance.current().theme.id).toBe(LIGHT_THEME_ID);
    colorScheme.change('dark');
    expect(appearance.current().theme.id).toBe(DARK_THEME_ID);
    expect(listener).toHaveBeenCalledTimes(2);
  });

  test('选的是固定主题：系统切深浅时主题不动，但系统深浅要报出去，照样通知', () => {
    const { config, colorScheme, appearance, listener } = setUp('dark');
    config.write({ theme: LIGHT_THEME_ID });
    expect(appearance.current()).toMatchObject({ systemKind: 'dark', kind: 'light' });
    colorScheme.change('light');
    expect(appearance.current()).toMatchObject({ systemKind: 'light', kind: 'light' });
    expect(appearance.current().theme.id).toBe(LIGHT_THEME_ID);
    expect(listener).toHaveBeenCalledTimes(2);
  });

  test('选的插件主题卸了：回到同一种明暗的内置主题、记下是哪个；装回来换回去', async () => {
    const { root, config, appearance } = setUp();
    const paper = 'alice.themes/paper';
    const plugin = await installThemePlugin(root, paper);
    config.write({ theme: paper });
    expect(appearance.current().theme.id).toBe(paper);
    await plugin.dispose();
    expect(appearance.current()).toMatchObject({ missingThemeId: paper, kind: 'light' });
    expect(appearance.current().theme.id).toBe(LIGHT_THEME_ID);
    await installThemePlugin(root, paper);
    expect(appearance.current()).toMatchObject({ missingThemeId: null });
    expect(appearance.current().theme.id).toBe(paper);
  });

  test('改字号：字阶和行高跟着变', () => {
    const { config, appearance } = setUp();
    config.write({ uiFontSize: 13 });
    expect(appearance.current().text.base).toBe(13);
    expect(appearance.current().rows.compact).toBe(22);
  });
});
