import { extensionCondition } from '@openatelier/protocol';
import { ExtensionRegistry } from '@openatelier/sdk/extension-registry';
import type { Context } from 'cordis';
import { PageActivator, type PageActivatorOptions } from './page-activator.ts';
import { PageLoader, type PageLoaderOptions } from './page-loader.ts';
import { PageServices } from './page-services.ts';
import { followPluginList } from './plugin-list-follower.ts';
import { rulePluginOf } from './plugin-table.ts';

/** 起页面这一侧的插件机制要的：加载器、触发器自己的那几样，加上入口给的「是不是亲手点」。 */
export interface PagePluginsParts
  extends
    Omit<PageLoaderOptions, 'services' | 'extensions'>,
    Omit<PageActivatorOptions, 'loader' | 'extensions'> {
  readonly isUserGesture: () => boolean;
}

/**
 * 在 `root` 上起页面这一侧的插件机制（需求 0250、0252、0255）：服务中介、扩展点登记表、加载器、触发器、跟着本机 host 的插件
 * 列表，互相接好。入口和测试都走它，
 * 不各拼一份。
 */
export function startPagePlugins(
  root: Context,
  parts: PagePluginsParts,
): { readonly loader: PageLoader; readonly activator: PageActivator } {
  const { pluginTable } = parts;
  const services = new PageServices({
    hosts: () => root.get('hosts'),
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
  const loader = new PageLoader(root, {
    pluginTable,
    importModule: parts.importModule,
    isReachable: parts.isReachable,
    afterDelay: parts.afterDelay,
    services,
    extensions,
  });
  const activator = new PageActivator(root, {
    pluginTable,
    loader,
    origin: parts.origin,
    extensions,
    ...(parts.builtIn === undefined ? {} : { builtIn: parts.builtIn }),
  });
  activatorRef.current = activator;
  followPluginList(root, pluginTable);
  return { loader, activator };
}
