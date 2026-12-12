import type { PluginMarketService } from './plugin-market-service.ts';
import { RemoteError } from '@openatelier/protocol';
import {
  PLUGIN_MARKET_NOT_CONNECTED,
  type AppearanceApi,
  type AppearanceService,
  type PluginMarketApi,
  type ThemeRegistry,
} from '@openatelier/sdk';

// 内核页面侧两个门面的实现（需求 0283）：插件表和市场、外观。都是转给已有的服务，不另存一份状态；工作台挂内核服务、testkit 造
// 测试用的门面都用这一份

const NOT_SUBSCRIBED = (): void => undefined;

/**
 * 插件表和市场 `openatelier.shell/plugin-market` 的实现：转给本机 host 的插件市场服务。页面这一侧的插件机制还没起（只测外壳）时
 * 没有它：当没连上，发操作回 `UNAVAILABLE`。
 */
export function pluginMarketFacadeOf(
  market: () => PluginMarketService | undefined,
): PluginMarketApi {
  return {
    view: () => market()?.current() ?? PLUGIN_MARKET_NOT_CONNECTED,
    subscribe: (listener) => market()?.subscribe(listener) ?? NOT_SUBSCRIBED,
    call: async (method, input) => {
      const service = market();
      if (service === undefined) {
        throw new RemoteError({ code: 'UNAVAILABLE', message: '没有插件市场' });
      }
      return service.call(method, input);
    },
  };
}

/**
 * 外观 `openatelier.shell/appearance` 的实现：主题表、现在的外观。外观服务由页面入口在画出界面之前放上，只测外壳的上下文里没有：
 * 读现在的外观回 `UNAVAILABLE`，订的时候只订主题表。
 */
export function appearanceFacadeOf(
  themes: ThemeRegistry,
  appearance: () => AppearanceService | undefined,
): AppearanceApi {
  return {
    themes: () => themes.list(),
    current: () => {
      const service = appearance();
      if (service === undefined) {
        throw new RemoteError({ code: 'UNAVAILABLE', message: '外观还没放上' });
      }
      return service.current();
    },
    subscribe: (listener) => {
      const stopThemes = themes.subscribe(listener);
      const stopAppearance = appearance()?.watch(listener) ?? NOT_SUBSCRIBED;
      return () => {
        stopThemes();
        stopAppearance();
      };
    },
  };
}
