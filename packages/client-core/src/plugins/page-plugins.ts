import { extensionCondition, PLUGIN_DISABLED_REASONS } from '@openatelier/protocol';
import { ExtensionRegistry } from '@openatelier/sdk/extension-registry';
import type { Context } from 'cordis';
import { PageActivator, type PageActivatorOptions } from './page-activator.ts';
import { PageLoader, type PageLoaderOptions } from './page-loader.ts';
import { PageServices } from './page-services.ts';
import { PluginMarketService } from './plugin-market-service.ts';
import { rulePluginOf, type ListedPlugin, type PluginTable } from './plugin-table.ts';
import { UiGroupController, type UiGroupControllerParts, type UiRoleStates } from './ui-group.ts';

// 插件表的占位要的那几样；还没连上、本机 host 换了时是空的
function listedPluginsOf(market: PluginMarketService): ListedPlugin[] {
  const plugins = market.current().list?.plugins ?? [];
  return plugins.map((plugin) => ({
    id: plugin.id,
    kind: plugin.kind,
    name: plugin.name,
    state: plugin.state,
    isInstalled: plugin.version !== undefined,
    isStoppedByProblem: plugin.disabledReason === PLUGIN_DISABLED_REASONS.problem,
    isUninstalled: plugin.uninstalled !== undefined,
    canInstall: plugin.latest?.isInstallable === true,
  }));
}

/** 服务中介（需求 0252）：插件经 `ctx.services` 拿门面，调用方是哪个插件、哪一代按插件表认。 */
function pageServicesOf(
  root: Context,
  pluginTable: PluginTable,
  isUserGesture: () => boolean,
): PageServices {
  return new PageServices({
    hosts: () => root.get('hosts'),
    shell: () => root.get('shellServices'),
    isUserGesture,
    pluginOf: (id) => {
      const entry = pluginTable.entryOf(id)?.entry;
      return entry === undefined
        ? undefined
        : { ...rulePluginOf(entry), version: entry.version, generation: entry.generation };
    },
  });
}

/** 起页面这一侧的插件机制要的：加载器、触发器自己的那几样，加上入口给的「是不是亲手点」、界面插件版本组要的那几样。 */
export interface PagePluginsParts
  extends
    Omit<PageLoaderOptions, 'services' | 'extensions' | 'layers' | 'onFirstFrame'>,
    Omit<PageActivatorOptions, 'loader' | 'extensions' | 'onOutcome'> {
  readonly isUserGesture: () => boolean;
  /** 界面系统插件版本组（需求 0265）要入口给的：提示、整页重载、交给安全模式页、窗口看不看得见、主进程那一侧。 */
  readonly uiGroup: Omit<
    UiGroupControllerParts,
    'hosts' | 'logger' | 'isUiChangeConfirmedHere' | 'afterDelay'
  >;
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
  /** 版本组里各角色还在不在起（需求 0269）：交给工作台运行时，担角色的契约没有提供方时据此分「还在起」和「起不来」。 */
  readonly uiRoles: UiRoleStates;
} {
  const { pluginTable } = parts;
  const services = pageServicesOf(root, pluginTable, parts.isUserGesture);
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
  // 建的时候就挂到 root 上（cordis 的服务），页签经 ctx.pluginMarket 拿；版本组问「是不是这个窗口确认换的」也问它
  const market = new PluginMarketService(root, { isUserGesture: parts.isUserGesture });
  const uiGroup = new UiGroupController({
    ...parts.uiGroup,
    hosts: () => root.get('hosts'),
    logger: root.logger('plugins'),
    isUiChangeConfirmedHere: (id) => market.isUiChangeConfirmedHere(id),
    afterDelay: parts.afterDelay,
  });
  root.inject(['hosts'], (scope) => {
    scope.effect(() => scope.hosts.subscribe(() => uiGroup.handleHostChange()), 'plugins.uiGroup');
    // 订上之前可能已经握过手了
    uiGroup.handleHostChange();
  });
  // 加载器自己的那几样照入口给的整份交（多给的它不读）：逐项抄会漏掉新加的选项
  const loader = new PageLoader(root, {
    ...parts,
    services,
    extensions,
    layers: () => root.get('windowLayers'),
    onFirstFrame: (entry) => uiGroup.reportFirstFrame(entry),
  });
  const activator = new PageActivator(root, {
    pluginTable,
    loader,
    origin: parts.origin,
    extensions,
    onOutcome: (entry, outcome) => uiGroup.handleOutcome(entry, outcome),
    onReplaced: (running, next) => uiGroup.handleReplaced(running, next),
    ...(parts.builtIn === undefined ? {} : { builtIn: parts.builtIn }),
  });
  activatorRef.current = activator;
  market.subscribe(() => pluginTable.applyList(listedPluginsOf(market)));
  return { loader, activator, market, uiRoles: uiGroup };
}
