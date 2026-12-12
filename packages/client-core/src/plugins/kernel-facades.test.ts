// 内核页面侧门面的实现（需求 0283）：服务不在时怎么答。服务在时的行为由设置「界面插件」页、外观页的测试经门面验
import { PLUGIN_MARKET_NOT_CONNECTED } from '@openatelier/protocol';
import { Context as RootContext } from 'cordis';
import { describe, expect, test, vi } from 'vitest';
import { lightTheme } from '../appearance/themes/light.ts';
import { ThemeRegistryService } from '../registries/theme-registry.ts';
import { TEST_HOST_ID } from '../hosts/testing.ts';
import { appearanceFacadeOf, pluginMarketFacadeOf } from './kernel-facades.ts';
import { PluginTable } from './plugin-table.ts';

describe('内核页面侧门面（需求 0283）', () => {
  test('插件表：没有插件市场时当没连上，订阅不出错，发操作回 UNAVAILABLE', async () => {
    const facade = pluginMarketFacadeOf(() => undefined);
    expect(facade.view()).toBe(PLUGIN_MARKET_NOT_CONNECTED);
    expect(() => facade.subscribe(() => undefined)()).not.toThrow();
    await expect(
      facade.call('reload', { hostId: TEST_HOST_ID, id: 'alice.demo' }),
    ).rejects.toMatchObject({
      code: 'UNAVAILABLE',
    });
  });

  test('外观：外观服务还没放上时读现在的外观回 UNAVAILABLE，主题表照读、变了照通知', () => {
    const themes = new ThemeRegistryService(new RootContext(), new PluginTable());
    const facade = appearanceFacadeOf(themes, () => undefined);
    const listener = vi.fn<() => void>();
    const stop = facade.subscribe(listener);
    themes.register(lightTheme);
    expect(facade.themes()).toEqual([lightTheme]);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(() => facade.current()).toThrow(expect.objectContaining({ code: 'UNAVAILABLE' }));
    stop();
  });
});
