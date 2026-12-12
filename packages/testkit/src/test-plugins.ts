import type { createTestPageLoader, TestLocalHost } from '@openatelier/client-core/testing';
import type { PluginKind, RegistryEntry, Registrations } from '@openatelier/protocol';
import type { Context, PagePluginContext } from '@openatelier/sdk';

/** 测试插件的入口拿到的 ctx：第 2 版前端 ctx 的成员，加上 cordis 上下文本身（只编进测试构建的夹具要用 `inject`）。 */
type TestPluginContext = PagePluginContext & Context;

/**
 * 插件前端部分的入口模块。`inject` 只给内核测试插件用：第 2 版 ctx 里没有的登记表（open 等），测试工具包进
 * `ctx.inject` 拿（需求 0252 出入）。
 */
export interface TestPluginModule {
  readonly inject?: readonly string[];
  apply(ctx: TestPluginContext): unknown;
}

// 页面加载器交给入口的是插件的 cordis 上下文，第 2 版成员挂在它上面、类型里没有：认一下再当第 2 版 ctx 交
function isTestPluginContext(ctx: Context): ctx is TestPluginContext {
  return Reflect.get(ctx, 'services') !== undefined && Reflect.get(ctx, 'components') !== undefined;
}

/** 测试里装的一个插件：id、种类（不写是个人插件）、要用的服务、静态登记的组件和卡片种类（产物清单里的那几个）、入口模块。 */
export interface TestPlugin {
  readonly id: string;
  readonly kind?: PluginKind;
  /** 清单里写的 `requires`（需求 0269）：系统插件经 `ctx.services.use` 拿内核门面时要写，一般直接拿插件的 plugin.json 里那份。 */
  readonly requires?: RegistryEntry['page']['requires'];
  readonly components?: readonly string[];
  readonly cardTypes?: Registrations['cardTypes'];
  readonly module: TestPluginModule;
}

/** 装测试插件的那一套：页面加载器和它连着的假本机 host（client-core 的 `createTestPageLoader`）。 */
export type TestPages = ReturnType<typeof createTestPageLoader> & { readonly host: TestLocalHost };

/**
 * 经页面加载器把这几个插件装上（跟页面上一样：假本机 host 的注册表里多一条、触发它，加载器按地址 import、挂身份、apply），
 * 等它们都报了「起好了」；回卸掉它们的函数（从注册表撤掉，登记跟着撤掉）。
 * @throws 有插件没起来时（入口形状不对、`apply` 抛错），带上报给 host 的原因
 */
export async function installTestPlugins(
  pages: TestPages,
  plugins: readonly TestPlugin[],
): Promise<() => Promise<void>> {
  const uninstalls: (() => Promise<void>)[] = [];
  for (const plugin of plugins) {
    const uninstall = await pages.install({
      id: plugin.id,
      ...(plugin.kind === undefined ? {} : { kind: plugin.kind }),
      ...(plugin.requires === undefined ? {} : { requires: plugin.requires }),
      ...(plugin.components === undefined ? {} : { components: plugin.components }),
      ...(plugin.cardTypes === undefined ? {} : { cardTypes: plugin.cardTypes }),
      inject: plugin.module.inject ?? [],
      apply: (ctx) => {
        if (!isTestPluginContext(ctx)) {
          throw new Error(`插件 ${plugin.id} 的 ctx 上没有第 2 版的成员`);
        }
        return plugin.module.apply(ctx);
      },
    });
    uninstalls.push(uninstall);
  }
  const ids = new Set(plugins.map(({ id }) => id));
  const failed = pages.host
    .pageStarts()
    .filter((report) => ids.has(report.id) && report.outcome !== 'started');
  if (failed.length > 0) {
    throw new Error(`插件没起来：${JSON.stringify(failed)}`);
  }
  return async () => {
    for (const uninstall of uninstalls.toReversed()) {
      await uninstall();
    }
  };
}
