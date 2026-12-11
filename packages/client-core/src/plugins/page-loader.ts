import {
  pluginsContract,
  type HostId,
  type PluginDiagnosticInfo,
  type RegistryEntry,
} from '@openatelier/protocol';
import type { PluginSelf } from '@openatelier/sdk';
import type { Context, Fiber } from 'cordis';
import { pluginFilesBase, pluginFileUrl } from './plugin-files-base.ts';
import type { PluginRoster } from './plugin-roster.ts';

/** {@link PageLoader} 要的东西。 */
export interface PageLoaderOptions {
  readonly roster: PluginRoster;
  /** 页面的源（`location.origin`）：前端部分一律同源取（方案第 2.10 节）。 */
  readonly origin: string;
  /** 按地址 import 一个模块：浏览器里就是 `import()`，测试换成查表。 */
  readonly importModule: (url: string) => Promise<unknown>;
  /** 测试构建编进页面的夹具插件（只有 mode=test 的构建有，别的构建不给）：不经 host，一开始就起。 */
  readonly builtIn?: readonly BuiltInPlugin[];
}

/**
 * 测试构建编进页面的一个夹具插件（需求 0242，主对话定的出入：删的是出厂表，测试构建的夹具表留着、改成第 2 版）：注册表的
 * 一条照它的第 2 版源清单拼，代码由构建按包名 import；起法跟注册表里的同一条，只是模块不按地址取。
 */
export interface BuiltInPlugin {
  readonly entry: RegistryEntry;
  readonly load: () => Promise<unknown>;
}

/** 入口模块的形状：只认 `inject` 和 `apply`。 */
interface PageModule {
  readonly inject: readonly string[];
  readonly apply: (ctx: Context) => unknown;
}

/** 要起的一个插件：注册表里的哪一条、结果报给哪台 host（编进页面的夹具没连本机 host 时不报）。 */
interface LoadTarget {
  readonly hostId: HostId | null;
  readonly entry: RegistryEntry;
}

/** 起着的一个插件：注册表里的哪一条、它的外层 fiber。 */
interface Loaded {
  readonly entry: RegistryEntry;
  readonly fiber: Fiber;
}

const PAGE_FILE = 'page.js';

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return (
    typeof value === 'object' && value !== null && typeof Reflect.get(value, 'then') === 'function'
  );
}

/** @throws 入口模块的形状不对时 */
function moduleOf(raw: unknown): PageModule {
  const apply: unknown =
    typeof raw === 'object' && raw !== null ? Reflect.get(raw, 'apply') : undefined;
  const inject: unknown =
    typeof raw === 'object' && raw !== null ? Reflect.get(raw, 'inject') : undefined;
  if (typeof apply !== 'function') {
    throw new TypeError('前端部分的入口要导出 apply 函数');
  }
  const isInjectValid =
    inject === undefined ||
    (Array.isArray(inject) && inject.every((name) => typeof name === 'string'));
  if (!isInjectValid) {
    throw new TypeError('前端部分的入口的 inject 要是服务名的字符串数组');
  }
  const names: readonly string[] = Array.isArray(inject) ? inject.map(String) : [];
  return { inject: names, apply: (ctx) => Reflect.apply(apply, undefined, [ctx]) };
}

function selfOf(entry: RegistryEntry): PluginSelf {
  return {
    id: entry.id,
    version: entry.version,
    get dataDir(): string {
      throw new Error('前端部分没有私有目录：ctx.self.dataDir 只在后台部分有');
    },
  };
}

function isSameGeneration(loaded: Loaded, entry: RegistryEntry): boolean {
  return loaded.entry.version === entry.version && loaded.entry.generation === entry.generation;
}

/**
 * 页面的插件加载器（需求 0242，方案第 1.1 节的 `PageLoader`，原来的 `installed-plugins-service.ts`）：跟着提供这个页面的
 * 本机 host 的注册表，按 `pluginFilesBase` 拼的地址 `import()` 有前端部分的插件、建 fiber、跑 `apply`，结果经
 * `reportPageStart` 报给 host。换了版本或代数的停掉旧的、起新的，注册表里没了的停掉。每个插件一个外层 fiber，里面
 * `isolate('self')` 挂上 `ctx.self`，身份记进身份表。一个插件 import 不上、`apply` 抛错只有它不起。
 * 这一版照旧「收到注册表就起」；按需触发、超时、取文件失败只在本窗口提示，落在 K5。
 */
export class PageLoader {
  private readonly home: Context;
  private readonly options: PageLoaderOptions;
  private readonly loaded = new Map<string, Loaded>();
  // 注册表一次次变，起停排成一队，一个做完再做下一个，每次都按那时的最新表来
  private reconciling: Promise<void> = Promise.resolve();
  // ctx.hosts 就位、订上它的变化那一刻：inject 的回调在微任务里才跑，那之前起停还没开始
  private readonly watching = Promise.withResolvers<void>();

  constructor(ctx: Context, options: PageLoaderOptions) {
    this.home = ctx;
    this.options = options;
    ctx.inject(['hosts'], (scope) => {
      scope.effect(() => scope.hosts.subscribe(() => this.handleHostChange()), 'pageLoader.hosts');
      this.handleHostChange();
      this.watching.resolve();
    });
  }

  /** 等订上 `ctx.hosts`、注册表引起的起停都做完；测试等页面稳下来用（`ctx.hosts` 一直不来就一直等）。 */
  async whenSettled(): Promise<void> {
    await this.watching.promise;
    await this.reconciling;
  }

  private handleHostChange(): void {
    this.reconciling = this.reconciling
      .then(() => this.reconcile())
      .catch((error: unknown) =>
        this.home.logger('plugins').error('按本机 host 的注册表起停前端部分时出错', error),
      );
  }

  private async reconcile(): Promise<void> {
    const local = this.home.get('hosts')?.local();
    const builtIn = this.options.builtIn ?? [];
    const entries = (local?.plugins ?? []).filter((entry) => entry.page.parts.includes('page'));
    const wanted = [...builtIn.map(({ entry }) => entry), ...entries];
    await this.unloadStale(new Map(wanted.map((entry) => [entry.id, entry])));
    const hostId = local?.hostId ?? null;
    for (const plugin of builtIn.filter(({ entry }) => !this.loaded.has(entry.id))) {
      await this.start({ hostId, entry: plugin.entry }, plugin.load);
    }
    if (hostId === null) {
      return;
    }
    for (const entry of entries.filter(({ id }) => !this.loaded.has(id))) {
      await this.load({ hostId, entry });
    }
  }

  // 注册表里没了、换了版本或代数的先停掉
  private async unloadStale(wanted: ReadonlyMap<string, RegistryEntry>): Promise<void> {
    for (const [id, loaded] of this.loaded) {
      const next = wanted.get(id);
      const isCurrent = next !== undefined && isSameGeneration(loaded, next);
      if (!isCurrent) {
        await this.unload(id);
      }
    }
  }

  // 本机 host 注册表里的：按 pluginFilesBase 拼的同源地址取前端部分
  private async load(target: LoadTarget & { readonly hostId: HostId }): Promise<void> {
    const { hostId, entry } = target;
    const base = pluginFilesBase(hostId, { origin: this.options.origin, localHostId: hostId });
    if (base === undefined) {
      return;
    }
    await this.start(target, () =>
      this.options.importModule(pluginFileUrl(base, entry, PAGE_FILE)),
    );
  }

  private async start(target: LoadTarget, importEntry: () => Promise<unknown>): Promise<void> {
    const { entry } = target;
    let module: PageModule;
    try {
      module = moduleOf(await importEntry());
    } catch (error) {
      this.home.logger('plugins').error(`插件 ${entry.id} 的前端部分没加载上`, error);
      this.report(target, { code: 'load-failed', params: { message: messageOf(error) } });
      return;
    }
    const started = Promise.withResolvers<Fiber>();
    const fiber = this.home.plugin({
      name: entry.id,
      apply: (outer: Context) => {
        // 身份挂在真的 fiber 上：plugin() 返回的是包了一层 then 的对象，登记表从调用方往上找到的是这个
        this.options.roster.attach(outer.fiber, {
          id: entry.id,
          kind: entry.kind,
          version: entry.version,
          components: entry.page.registrations.components.map(({ type }) => type),
        });
        const scope = outer.isolate('self');
        scope.provide('self', selfOf(entry));
        started.resolve(
          scope.plugin({
            name: entry.id,
            inject: [...module.inject],
            apply: (ctx: Context) => this.applyModule(target, module, ctx),
          }),
        );
      },
    });
    this.loaded.set(entry.id, { entry, fiber });
    try {
      await fiber;
      await started.promise;
    } catch {
      // 失败已经经 applyModule 报给 host，cordis 也记了错误日志；一个插件起不来不影响别的
    }
  }

  // 包一层 apply：知道它起好了还是抛错了，插件自己的 apply 照原样跑
  private applyModule(target: LoadTarget, module: PageModule, ctx: Context): unknown {
    const fail = (error: unknown): never => {
      this.report(target, { code: 'apply-failed', params: { message: messageOf(error) } });
      throw error;
    };
    let result: unknown;
    try {
      result = module.apply(ctx);
    } catch (error) {
      return fail(error);
    }
    if (!isPromiseLike(result)) {
      this.report(target, undefined);
      return result;
    }
    return Promise.resolve(result).then((value) => {
      this.report(target, undefined);
      return value;
    }, fail);
  }

  private async unload(id: string): Promise<void> {
    const loaded = this.loaded.get(id);
    this.loaded.delete(id);
    await loaded?.fiber.dispose();
  }

  // 报给 host 是记账，报不上（断线了、host 没这个服务）不影响插件在页面上跑，记日志就够
  private report(target: LoadTarget, failed: PluginDiagnosticInfo | undefined) {
    const { hostId, entry } = target;
    const hosts = this.home.get('hosts');
    if (hosts === undefined || hostId === null) {
      return;
    }
    const { id, version, generation } = entry;
    const outcome = failed === undefined ? ('started' as const) : { failed };
    hosts
      .proxy(pluginsContract)
      .call('reportPageStart', { hostId, id, version, generation, outcome })
      .catch((error: unknown) => {
        this.home.logger('plugins').warn(`插件 ${id} 起没起好没报给 host`, error);
      });
  }
}
