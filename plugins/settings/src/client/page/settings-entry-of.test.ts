// 设置交给内核的入口（需求 0263、0269、0270）：订阅只答应「开没开变了」；从别处装插件时发「装」，再开到它的详情和装的那一步
import {
  hostIdSchema,
  PLUGIN_MARKET_NOT_CONNECTED,
  type PluginMarketApi,
  type PluginMarketMethod,
  type pluginsContract,
  type RpcOutput,
} from '@openatelier/sdk';
import { describe, expect, test, vi } from 'vitest';
import { PLUGIN_DETAIL_KIND, PLUGIN_STEP_KIND } from '../models/plugins.ts';
import { SETTINGS_PAGES } from '../registry/settings-definitions.ts';
import { ownPage, startTestSettings } from '../registry/testing.ts';
import { settingsEntryOf } from './settings-entry-of.ts';
import { SettingsUi } from './settings-ui.ts';

const GENERAL = 'openatelier.settings/general';
const LEVELS = 'openatelier.settings/levels';
const LOCAL_HOST = hostIdSchema.parse('host-local');
const PLUGIN = 'alice.later';

type MarketMethods = typeof pluginsContract.methods;

// 假插件表只答得了的那几个方法回什么
const MARKET_OUTPUTS: { readonly [Name in PluginMarketMethod]?: RpcOutput<MarketMethods[Name]> } = {
  install: { operationId: 'op-1' },
};

// 连着本机 host 的插件表：发什么都记下，「装」回一个操作号
function recordingMarket() {
  const calls: { readonly method: string; readonly input: unknown }[] = [];
  const market: PluginMarketApi = {
    view: () => ({ ...PLUGIN_MARKET_NOT_CONNECTED, hostId: LOCAL_HOST }),
    subscribe: () => () => undefined,
    settingsTabs: () => [],
    call: (method, input) => {
      calls.push({ method, input });
      const output = MARKET_OUTPUTS[method];
      if (output === undefined) {
        return Promise.reject(new Error(`假插件表答不了 ${method}`));
      }
      return Promise.resolve(output);
    },
  };
  return { market, calls };
}

function entryWithTabs() {
  const settings = startTestSettings();
  settings.registry.register(ownPage(GENERAL, { order: 1 }));
  settings.registry.register(ownPage(LEVELS, { order: 2 }));
  const { market, calls } = recordingMarket();
  const entry = settingsEntryOf({ ...settings, ui: new SettingsUi(), market });
  return { ...settings, entry, calls };
}

describe('设置入口', () => {
  test('开、关各通知一次；开着时换页签不通知', async () => {
    const { entry, page } = entryWithTabs();
    const listener = vi.fn<() => void>();
    const unsubscribe = entry.subscribe(listener);
    entry.toggle();
    await page.open(LEVELS);
    entry.close();
    unsubscribe();
    expect(listener).toHaveBeenCalledTimes(2);
  });

  test('用键盘打开的，这次打开要把光标放进搜索框；问过一次就忘掉', () => {
    const settings = startTestSettings();
    const ui = new SettingsUi();
    const entry = settingsEntryOf({ ...settings, ui, market: recordingMarket().market });
    entry.toggle({ isFromKeyboard: true });
    expect(ui.takeSearchExpectation()).toBe(true);
    expect(ui.takeSearchExpectation()).toBe(false);
    entry.toggle();
    entry.toggle();
    expect(ui.takeSearchExpectation()).toBe(false);
  });

  test('从别处装插件（需求 0260、0270，画布上「需要插件」的「安装」）：只发「装」（host 出确认卡），再开到它的详情和确认那一步；不点确认就不装', async () => {
    const { entry, page, calls } = entryWithTabs();
    const open = vi.spyOn(page, 'open').mockResolvedValue();
    await entry.open({ to: 'plugin', pluginId: PLUGIN, install: true });
    expect(calls).toEqual([{ method: 'install', input: { ids: [PLUGIN], hostId: LOCAL_HOST } }]);
    expect(open).toHaveBeenCalledWith(SETTINGS_PAGES.plugins, {
      path: [
        { kind: PLUGIN_DETAIL_KIND, target: { id: PLUGIN } },
        {
          kind: PLUGIN_STEP_KIND,
          target: {
            flow: 'market',
            operationId: 'op-1',
            retry: { action: 'install', ids: [PLUGIN] },
          },
        },
      ],
    });
  });

  test('打开到「界面插件」、一个插件的详情、「系统 › 关于」：只开，不发东西给 host（需求 0270、0288）', async () => {
    const { entry, page, calls } = entryWithTabs();
    const open = vi.spyOn(page, 'open').mockResolvedValue();
    await entry.open({ to: 'plugins' });
    await entry.open({ to: 'plugin', pluginId: PLUGIN });
    // 菜单「检查更新…」只剩这条路（0288 一审 S4）
    await entry.open({ to: 'about' });
    expect(calls).toEqual([]);
    expect(open.mock.calls).toEqual([
      [SETTINGS_PAGES.plugins],
      [SETTINGS_PAGES.plugins, { path: [{ kind: PLUGIN_DETAIL_KIND, target: { id: PLUGIN } }] }],
      [SETTINGS_PAGES.about],
    ]);
  });

  test('齿轮在哪报进设置的界面状态：面板从它长出来', () => {
    const settings = startTestSettings();
    const ui = new SettingsUi();
    const entry = settingsEntryOf({ ...settings, ui, market: recordingMarket().market });
    const box = { x: 10, y: 20, width: 30, height: 30 };
    entry.reportAnchor(box);
    expect(ui.anchorNow()).toEqual(box);
    entry.reportAnchor(null);
    expect(ui.anchorNow()).toBeNull();
  });
});
