import {
  PLUGIN_MARKET_NOT_CONNECTED,
  type PluginMarketMethod,
  type PluginMarketService,
  type PluginMarketView,
} from '@openatelier/client-core';
import { formatMessage, type WithHost } from '@openatelier/sdk';
import { overlaysContract, useText } from '@openatelier/ui';
import type { HostId, pluginsContract, RpcInput, RpcOutput } from '@openatelier/protocol';
import { useCallback, useSyncExternalStore } from 'react';
import { useShellService } from '../shell-service.ts';
import { useWorkbench } from '../workbench-context.ts';
import { safeModeMessages } from './safe-mode-messages.ts';

type Methods = typeof pluginsContract.methods;

const NOTHING_TO_SUBSCRIBE = (): (() => void) => () => undefined;

/** 安全模式页看到的本机 host 的插件管理，和往它发一个方法（没做成出一条提示）。 */
export interface SafeModeMarket {
  readonly view: PluginMarketView;
  /** 调一个方法：入参按本机 host 的 id 现拼（还没连上就不调，出一条提示）；回 host 的回答，没做成是 `undefined`。 */
  readonly call: <Name extends PluginMarketMethod>(
    method: Name,
    inputFor: (hostId: HostId) => WithHost<RpcInput<Methods[Name]>>,
  ) => Promise<RpcOutput<Methods[Name]> | undefined>;
}

function useMarketView(market: PluginMarketService | undefined): PluginMarketView {
  const subscribe = useCallback(
    (listener: () => void) =>
      market === undefined ? NOTHING_TO_SUBSCRIBE() : market.subscribe(listener),
    [market],
  );
  return useSyncExternalStore(subscribe, () => market?.current() ?? PLUGIN_MARKET_NOT_CONNECTED);
}

/**
 * 本机 host 的插件管理（需求 0267）：只对本机主机（`PluginMarketService` 跟着的就是本机 host），跟设置的「界面插件」页
 * 用同一个内核模型，不碰设置的界面代码。方法都要亲手点（契约写了 `requiresGesture`），在点击里调；没做成出一条提示。
 */
export function useSafeModeMarket(): SafeModeMarket {
  const { runtime } = useWorkbench();
  const market = runtime.pluginMarket();
  const view = useMarketView(market);
  const overlays = useShellService(overlaysContract);
  const text = useText(safeModeMessages);
  const { hostId } = view;
  const call = useCallback(
    async <Name extends PluginMarketMethod>(
      method: Name,
      inputFor: (hostId: HostId) => WithHost<RpcInput<Methods[Name]>>,
    ): Promise<RpcOutput<Methods[Name]> | undefined> => {
      if (market === undefined || hostId === null) {
        overlays.showToast(text.notConnected, 'warn');
        return undefined;
      }
      try {
        return await market.call(method, inputFor(hostId));
      } catch (error) {
        const problem = error instanceof Error ? error.message : String(error);
        overlays.showToast(formatMessage(text.actionFailed, { problem }), 'warn');
        return undefined;
      }
    },
    [market, hostId, overlays, text],
  );
  return { view, call };
}
