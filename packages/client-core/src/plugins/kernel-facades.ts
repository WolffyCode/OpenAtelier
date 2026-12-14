import type { AppUpdateCalls, AppUpdateEntry } from '../app-update/app-update-service.ts';
import type { PluginMarketService } from './plugin-market-service.ts';
import type { PluginTable } from './plugin-table.ts';
import {
  assertConfigScope,
  resolveConfig,
  type ConfigDefinition,
  type ConfigScope,
} from '@openatelier/config';
import { RemoteError, type ConfigChange, type HostId } from '@openatelier/protocol';
import {
  APP_UPDATE_NOT_CONNECTED,
  assertConfigAccess,
  PLUGIN_MARKET_NOT_CONNECTED,
  type AppearanceApi,
  type AppUpdateApi,
  type AppUpdateDesktopActions,
  type AppearanceService,
  type ConfigStore,
  type HostConnectionInfo,
  type HostConnections,
  type HostOverview,
  type HostsApi,
  type PluginMarketApi,
  type ScopedConfigStore,
  type ThemeRegistry,
} from '@openatelier/sdk';
import { callerScoped, type CallerScoped, type ShellCaller } from './shell-services.ts';
import type { z } from 'zod';

// 内核页面侧几个门面的实现（需求 0283、0284、0270、0291）：插件表和市场、外观、配置、主机、软件更新。都是转给已有的服务，不另存一份状态；工作台挂内核服务、
// testkit 造测试用的门面都用这一份

const NOT_SUBSCRIBED = (): void => undefined;

/** 插件表和市场门面转给的：本机 host 的插件市场服务（页面这一侧的插件机制还没起时没有）、页面的插件表。 */
export interface PluginMarketSources {
  readonly market: () => PluginMarketService | undefined;
  readonly pluginTable: PluginTable;
}

/**
 * 插件表和市场 `openatelier.shell/plugin-market` 的实现：市场转给本机 host 的插件市场服务，清单里的设置条目读插件表。页面这一侧
 * 的插件机制还没起（只测外壳）时没有市场：当没连上，发操作回 `UNAVAILABLE`。`shouldReloadUiHere` 见 {@link PluginMarketService.call}。
 */
export function pluginMarketFacadeOf(
  sources: PluginMarketSources,
  options: { readonly shouldReloadUiHere: boolean } = { shouldReloadUiHere: false },
): PluginMarketApi {
  const { market, pluginTable } = sources;
  return {
    view: () => market()?.current() ?? PLUGIN_MARKET_NOT_CONNECTED,
    subscribe: (listener) => {
      const stopMarket = market()?.subscribe(listener) ?? NOT_SUBSCRIBED;
      const stopTable = pluginTable.subscribe(listener);
      return () => {
        stopMarket();
        stopTable();
      };
    },
    settingsTabs: () => pluginTable.declaredSettingsTabs(),
    call: async (method, input) => {
      const service = market();
      if (service === undefined) {
        throw new RemoteError({ code: 'UNAVAILABLE', message: '没有插件市场' });
      }
      return service.call(method, input, options);
    },
  };
}

/**
 * 内核挂的插件表和市场（需求 0269）：按调用方建。插件（设置）确认的卡上有界面系统插件时，换好以后这个窗口自己重新载入界面；
 * 内核自己（安全模式页）确认的不算，它自己数改了几处、让用户点「重新载入界面」。
 */
export function pluginMarketProviderOf(
  sources: PluginMarketSources,
): CallerScoped<PluginMarketApi> {
  return callerScoped((caller) =>
    pluginMarketFacadeOf(sources, { shouldReloadUiHere: caller !== undefined }),
  );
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

/** 配置服务不在时（只测外壳的上下文）：读的是默认值，改不了。 */
function unavailableConfig(): RemoteError {
  return new RemoteError({ code: 'UNAVAILABLE', message: '配置服务还没放上，配置改不了' });
}

/** 按调用方核过权限、再转给内核配置服务的一种范围（设备范围直接调，主机范围经 forHost）。 */
function scopedConfigOf<Scope extends ConfigScope>(
  caller: ShellCaller,
  scope: Scope,
  store: () => ScopedConfigStore<Scope> | undefined,
): ScopedConfigStore<Scope> {
  const checked = (config: ConfigDefinition, operation: 'read' | 'write'): void => {
    assertConfigScope(config, scope);
    assertConfigAccess(config.category, operation, caller);
  };
  return {
    get: <Schema extends z.ZodObject>(config: ConfigDefinition<Schema, Scope>) => {
      checked(config, 'read');
      return store()?.get(config) ?? resolveConfig(config, {});
    },
    problems: (config) => {
      checked(config, 'read');
      return store()?.problems(config) ?? [];
    },
    watch: (config, listener) => {
      checked(config, 'read');
      return store()?.watch(config, listener) ?? NOT_SUBSCRIBED;
    },
    update: async (config, changes: readonly ConfigChange[]) => {
      checked(config, 'write');
      const target = store();
      if (target === undefined) {
        throw unavailableConfig();
      }
      await target.update(config, changes);
    },
  };
}

/**
 * 配置 `openatelier.shell/client-config` 的实现（需求 0284）：转给页面的配置服务（`ctx.config`，根上那一份）。配置服务按调用方的
 * fiber 认身份，经门面调时 fiber 是内核的，所以先按门面交来的调用方核一次分类权限（只读写自己的分类；核心分类都能读、只有系统插件能
 * 写），再交给它。主机范围的经 `forHost`：每次调都再问配置服务一次，本机 host 换了照它的规矩抛。只测外壳、没有配置服务时读默认值。
 */
export function clientConfigFacadeOf(
  config: () => ConfigStore | undefined,
): CallerScoped<ConfigStore> {
  return callerScoped((caller) => ({
    ...scopedConfigOf(caller, 'device', config),
    forHost: (hostId: HostId) => {
      const target = config();
      if (target === undefined) {
        throw unavailableConfig();
      }
      target.forHost(hostId);
      return scopedConfigOf(caller, 'host', () => config()?.forHost(hostId));
    },
  }));
}

// 握手时报的那几样：一次握手一起填上，没握手过都是 null
function overviewOf(info: HostConnectionInfo | undefined): HostOverview | undefined {
  if (info === undefined) {
    return undefined;
  }
  const { hostVersion, safeMode, dataDirectory, hostName, pluginApi } = info;
  const hasShakenHands =
    hostVersion !== null &&
    safeMode !== null &&
    dataDirectory !== null &&
    hostName !== null &&
    pluginApi !== null;
  if (!hasShakenHands) {
    return undefined;
  }
  return { version: hostVersion, isSafeMode: safeMode, dataDirectory, name: hostName, pluginApi };
}

/**
 * 主机 `openatelier.shell/hosts` 的实现（需求 0270、0288）：转给页面的主机连接服务（`ctx.hosts`）。只测外壳、没有连接服务时当一台
 * 都没连过。`revealLocalDataDirectory` 是 Mac 客户端交来的「在访达里显示本机 host 的数据目录」，浏览器页面里没有。
 */
export function hostsFacadeOf(
  hosts: () => Pick<HostConnections, 'local' | 'get' | 'list' | 'subscribe'> | undefined,
  revealLocalDataDirectory: (() => void) | undefined,
): HostsApi {
  const canReveal = (hostId: HostId): boolean => {
    const isLocal = hosts()?.local()?.hostId === hostId;
    return isLocal && revealLocalDataDirectory !== undefined;
  };
  return {
    localId: () => hosts()?.local()?.hostId ?? null,
    hostIds: () =>
      (hosts()?.list() ?? []).flatMap(({ hostId }) => (hostId === null ? [] : [hostId])),
    state: (hostId) => hosts()?.get(hostId)?.state,
    subscribe: (listener) => hosts()?.subscribe(listener) ?? NOT_SUBSCRIBED,
    overview: (hostId) => overviewOf(hosts()?.get(hostId)),
    canRevealDataDirectory: canReveal,
    revealDataDirectory: (hostId) => {
      if (revealLocalDataDirectory === undefined || !canReveal(hostId)) {
        throw new RemoteError({
          code: 'UNAVAILABLE',
          message: '只有 Mac 客户端里本机的数据目录能在访达里显示',
        });
      }
      revealLocalDataDirectory();
    },
  };
}

/**
 * 软件更新 `openatelier.shell/client-app-update` 的实现（需求 0291）：转给页面入口交给运行时的那一份入口，浮岛读的也是它。没有
 * 入口（只测外壳、没有本机 host 的场合）时当没连上；没有桌面桥（浏览器页面）时装、退回这几样做不了。亲手点由门面按契约核。
 */
export function appUpdateFacadeOf(entry: AppUpdateEntry | undefined): AppUpdateApi {
  const service = (): AppUpdateCalls => {
    if (entry === undefined) {
      throw new RemoteError({ code: 'UNAVAILABLE', message: '这个页面没有软件更新' });
    }
    return entry.service;
  };
  const desktop = (): AppUpdateDesktopActions => {
    if (entry?.actions === undefined) {
      throw new RemoteError({ code: 'UNAVAILABLE', message: '只能在 Mac 客户端里装、退回' });
    }
    return entry.actions;
  };
  return {
    view: () => entry?.service.current() ?? APP_UPDATE_NOT_CONNECTED,
    subscribe: (listener) => entry?.service.subscribe(listener) ?? NOT_SUBSCRIBED,
    // 回 Promise 的做不了时回失败的 Promise，调用方照常 .catch（门面拒的同步抛，见 AppUpdateApi）
    check: async (isManual) => service().check(isManual),
    download: async () => service().download(),
    cancelDownload: async () => service().cancelDownload(),
    retry: async () => service().retry(),
    skip: async (version) => service().skip(version),
    dismiss: async () => service().dismiss(),
    canInstall: () => entry?.actions !== undefined,
    install: async (version) => desktop().install(version),
    swapBack: async () => desktop().swapBack(),
    revealApp: () => desktop().revealApp(),
    openReleasesPage: () => desktop().openReleasesPage(),
  };
}
