import {
  PluginTable,
  AppearanceRuntimeService,
  createClientRoot,
  createMemoryPage,
  startWorkbench,
} from '@openatelier/client-core';
import { TEST_APP } from '@openatelier/client-core/testing';
import { appearanceConfig, DARK_THEME_ID, LIGHT_THEME_ID, SYSTEM_THEME } from '@openatelier/sdk';
import { createMemoryConfig } from '@openatelier/testkit';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { colorSchemeOf, followAppearance } from './appearance.ts';
import { APPEARANCE_STYLE_ATTRIBUTE, APPEARANCE_STYLE_KEY } from './boot/appearance-boot.ts';

const SELECTOR = `style[${APPEARANCE_STYLE_ATTRIBUTE}]`;

/** 假的 `matchMedia` 结果：`change` 跟系统切了深浅一样。 */
class FakeQuery extends EventTarget {
  private isLight: boolean;

  constructor(isLight: boolean) {
    super();
    this.isLight = isLight;
  }

  get matches(): boolean {
    return this.isLight;
  }

  change(isLight: boolean): void {
    this.isLight = isLight;
    this.dispatchEvent(new Event('change'));
  }
}

async function setUp() {
  const root = createClientRoot();
  const config = createMemoryConfig();
  const runtime = await startWorkbench({
    pluginTable: new PluginTable(),
    root,
    firstCanvas: { name: '画布 1', icon: 'house' },
    unreadableCanvas: { name: '读不出来的画布', icon: 'triangle-alert' },
    platform: createMemoryPage().platform,
    app: TEST_APP,
  });
  const query = new FakeQuery(false);
  const appearance = new AppearanceRuntimeService(root, {
    config,
    themes: runtime.themes,
    colorScheme: colorSchemeOf(() => query),
  });
  const window = { setBackgroundColor: vi.fn<(color: string) => void>() };
  const chromeOf = (id: string): string | undefined => runtime.themes.get(id)?.colors.chrome;
  return { runtime, config, query, appearance, window, chromeOf };
}

function pastedText(): string | null | undefined {
  return document.head.querySelector(SELECTOR)?.textContent;
}

afterEach(() => {
  document.head.querySelectorAll(SELECTOR).forEach((style) => style.remove());
  localStorage.removeItem(APPEARANCE_STYLE_KEY);
  vi.restoreAllMocks();
});

describe('页面跟着外观走（需求 0103）', () => {
  test('现在贴一次、留一份给首屏脚本、窗口换底色；配置变了整块再换', async () => {
    const { runtime, config, appearance, window, chromeOf } = await setUp();
    followAppearance(appearance, { document, window });
    expect(pastedText()).toContain('color-scheme:dark');
    expect(localStorage.getItem(APPEARANCE_STYLE_KEY)).toBe(pastedText());
    expect(window.setBackgroundColor).toHaveBeenLastCalledWith(chromeOf(DARK_THEME_ID));

    await config.update(appearanceConfig, [{ op: 'set', path: ['theme'], value: LIGHT_THEME_ID }]);
    expect(document.head.querySelectorAll(SELECTOR)).toHaveLength(1);
    expect(pastedText()).toContain('color-scheme:light');
    expect(localStorage.getItem(APPEARANCE_STYLE_KEY)).toBe(pastedText());
    expect(window.setBackgroundColor).toHaveBeenLastCalledWith(chromeOf(LIGHT_THEME_ID));
    await runtime.dispose();
  });

  test('跟随系统：系统切深浅时跟着换', async () => {
    const { runtime, config, query, appearance } = await setUp();
    await config.update(appearanceConfig, [{ op: 'set', path: ['theme'], value: SYSTEM_THEME }]);
    followAppearance(appearance, { document, window: undefined });
    expect(pastedText()).toContain('color-scheme:dark');
    query.change(true);
    expect(pastedText()).toContain('color-scheme:light');
    await runtime.dispose();
  });

  test('存不下给首屏脚本的那份：这一次照样贴上', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('满了', 'QuotaExceededError');
    });
    const { runtime, appearance } = await setUp();
    followAppearance(appearance, { document, window: undefined });
    expect(pastedText()).toContain('color-scheme:dark');
    await runtime.dispose();
  });

  test('外框色不是 #rrggbb 的插件主题：窗口底色不动，页面照样换', async () => {
    const { runtime, config, appearance, window } = await setUp();
    const light = runtime.themes.get(LIGHT_THEME_ID);
    if (light === undefined) {
      throw new Error('内置浅色主题没登记');
    }
    const id = 'alice.themes/paper';
    runtime.themes.register({ ...light, id, colors: { ...light.colors, chrome: 'rgb(1 2 3)' } });
    followAppearance(appearance, { document, window });
    window.setBackgroundColor.mockClear();
    await config.update(appearanceConfig, [{ op: 'set', path: ['theme'], value: id }]);
    expect(pastedText()).toContain('--oa-chrome:rgb(1 2 3)');
    expect(window.setBackgroundColor).not.toHaveBeenCalled();
    await runtime.dispose();
  });
});
