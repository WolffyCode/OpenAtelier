import { extensionCondition } from '@openatelier/protocol';
import { ExtensionRegistry } from '@openatelier/sdk/extension-registry';
import type { Context } from 'cordis';
import { PageActivator, type PageActivatorOptions } from './page-activator.ts';
import { PageLoader, type PageLoaderOptions } from './page-loader.ts';
import { PageServices } from './page-services.ts';
import { PluginMarketService } from './plugin-market-service.ts';
import { rulePluginOf, type ListedPlugin } from './plugin-table.ts';
import { UiGroupController, type UiGroupControllerParts } from './ui-group.ts';

// 插件表的占位要的那几样；还没连上、本机 host 换了时是空的
function listedPluginsOf(market: PluginMarketService): ListedPlugin[] {
  const plugins = market.current().list?.plugins ?? [];
  return plugins.map((plugin) => ({
    id: plugin.id,
    name: plugin.name,
    state: plugin.state,
    isInstalled: plugin.version !== undefined,
    isStoppedByProblem: plugin.disabledReason === 'problem',
    isUninstalled: plugin.uninstalled !== undefined,
    canInstall: plugin.latest?.isInstallable === true,
  }));
}

/** 起页面这一侧的插件机制要的：加载器、触发器自己的那几样，加上入口给的「是不是亲手点」、界面插件版本组要的那几样。 */
export interface PagePluginsParts
  extends
    Omit<PageLoaderOptions, 'services' | 'extensions' | 'layers' | 'onFirstFrame'>,
    Omit<PageActivatorOptions, 'loader' | 'extensions' | 'onOutcome'> {
  readonly isUserGesture: () => boolean;
  /** 界面系统插件版本组（需求 0265）要入口给的：提示、整页重载、交给安全模式页、窗口看不看得见、主进程那一侧。 */
  readonly uiGroup: Omit<UiGroupControllerParts, 'hosts' | 'logger'>;
}

/**
 * 在 `root` 上起页面这一侧的插件机制（需求 0250、0252、0255、0257、0265）：服务中介、扩展点登记表、加载器、触发器、界面系统
 * 插件的版本组，互相接好；本机
 * host 的插件市场 `ctx.pluginMarket`：「界面插件」页签和它的角标看它，插件表的名字和状态（页签占位写「已停用」「在更新」）也由
 * 它喂，一个窗口只订一份插件列表。入口和测试都走它，不各拼一份。
 */
export function startPagePlugins(
  root: Context,
  parts: PagePluginsParts,
): {
  readonly loader: PageLoader;
  readonly activator: PageActivator;
  readonly market: PluginMarketService;
} {
  const { pluginTable } = parts;
  const services = new PageServices({
    hosts: () => root.get('hosts'),
    shell: () => root.get('shellServices'),
    isUserGesture: parts.isUserGesture,
    pluginOf: (id) => {
      const current = pluginTable.entryOf(id);
      return current === undefined ? undefined : rulePluginOf(current.entry);
    },
  });
  // 登记表叫醒贡献方要经触发器，触发器要经加载器起插件、加载器又要登记表：先建登记表，叫醒时再找触发器
  const activatorRef: { current?: PageActivator } = {};
  const extensions = new ExtensionRegistry({
    side: 'page',
    activatePlugin: (id) => activatorRef.current?.activate(id) ?? Promise.resolve(),
    activatePoint: (name) =>
      activatorRef.current?.trigger(extensionCondition(name)) ?? Promise.resolve(),
    onRejected: (rejection) =>
      root.logger('plugins').warn('往口子里插的一条没登记上', JSON.stringify(rejection)),
  });
  const uiGroup = new UiGroupController({
    ...parts.uiGroup,
    hosts: () => root.get('hosts'),
    logger: root.logger('plugins'),
  });
  root.inject(['hosts'], (scope) => {
    scope.effect(() => scope.hosts.subscribe(() => uiGroup.handleHostChange()), 'plugins.uiGroup');
    // 订上之前可能已经握过手了
    uiGroup.handleHostChange();
  });
  const loader = new PageLoader(root, {
    pluginTable,
    importModule: parts.importModule,
    isReachable: parts.isReachable,
    afterDelay: parts.afterDelay,
    services,
    extensions,
    layers: () => root.get('windowLayers'),
    onFirstFrame: (entry) => uiGroup.reportFirstFrame(entry),
    prefsOf: parts.prefsOf,
  });
  const activator = new PageActivator(root, {
    pluginTable,
    loader,
    origin: parts.origin,
    extensions,
    onOutcome: (entry, outcome) => uiGroup.handleOutcome(entry, outcome),
    ...(parts.builtIn === undefined ? {} : { builtIn: parts.builtIn }),
  });
  activatorRef.current = activator;
  // 建的时候就挂到 root 上（cordis 的服务），页签经 ctx.pluginMarket 拿
  const market = new PluginMarketService(root, { isUserGesture: parts.isUserGesture });
  market.subscribe(() => pluginTable.applyList(listedPluginsOf(market)));
  return { loader, activator, market };
}
