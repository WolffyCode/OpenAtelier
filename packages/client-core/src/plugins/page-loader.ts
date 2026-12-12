import {
  pluginsContract,
  RemoteError,
  type PluginDiagnosticInfo,
  type PluginId,
  type RegistryEntry,
} from '@openatelier/protocol';
import type {
  LayerMount,
  PagePluginContext,
  PluginPrefs,
  PluginSelf,
  PluginTesting,
} from '@openatelier/sdk';
import { mountExtensions, type ExtensionRegistry } from '@openatelier/sdk/extension-registry';
import { effectOnFiber } from '@openatelier/sdk/fiber-bound';
import type { Context, Fiber } from 'cordis';
import type { PageServices } from './page-services.ts';
import type { PluginTestApis } from './plugin-test-apis.ts';
import type { WindowLayers } from './window-layers.ts';
import {
  pluginIdentityOf,
  rulePluginOf,
  type PluginTable,
  type TableEntry,
} from './plugin-table.ts';

/** {@link PageLoader} 要的东西。 */
export interface PageLoaderOptions {
  readonly pluginTable: PluginTable;
  /** 按地址 import 一个模块：浏览器里就是 `import()`，测试换成查表。 */
  readonly importModule: (url: string) => Promise<unknown>;
  /** 这个地址现在取不取得到（同源 `fetch` 一次）：取不到就只在这个窗口记「取不到」，不报给 host。 */
  readonly isReachable: (url: string) => Promise<boolean>;
  /**
   * 把一份样式表载进页面（需求 0269），等它载完，回撤掉它的函数：浏览器里是插一个 `<link rel="stylesheet">`，测试换成假的。
   * @throws 载不进（取不到、不是样式表）时
   */
  readonly loadStyle: (url: string) => Promise<() => void>;
  /** 过 `delayMs` 毫秒调 `callback`；返回取消的函数。 */
  readonly afterDelay: (delayMs: number, callback: () => void) => () => void;
  /** 前端部分的 `ctx.services` 由它挂（需求 0252）。 */
  readonly services: PageServices;
  /** 页面侧的扩展点登记表：前端部分的 `ctx.extensions` 读、插的就是它。 */
  readonly extensions: ExtensionRegistry;
  /** 内核窗口上的三层（需求 0265）：系统插件的 `ctx.layers` 往这里挂；工作台还没起来时没有。 */
  readonly layers: () => WindowLayers | undefined;
  /** 系统插件经 `ctx.layers.reportFirstFrame()` 报画出了第一帧（需求 0265）：认不认由界面插件版本组定。 */
  readonly onFirstFrame: (entry: RegistryEntry) => void;
  /** 这个插件那一份本机偏好（`ctx.prefs`，需求 0281）：插件每起一次读一次，键按插件 id 分。 */
  readonly prefsOf: (pluginId: PluginId) => PluginPrefs;
  /**
   * 插件经 `ctx.testing` 交测试接口的那张表（需求 0284）：只有开发模式、测试构建的页面入口和单测夹具给；不给时插件拿到的
   * `ctx.testing` 是 `undefined`。
   */
  readonly testing?: PluginTestApis | undefined;
}

/**
 * 要起的一个插件：注册表里的哪一条、结果报给哪台 host，入口从哪 import（地址，或者测试构建编进页面的夹具）；按地址取的、包里有
 * 样式的，`styleUrl` 是同一版那份 `page.css`。
 */
export interface PageLoadTarget extends TableEntry {
  readonly entryModule:
    | { readonly url: string; readonly styleUrl?: string | undefined }
    | { readonly load: () => Promise<unknown> };
}

/**
 * 起一次的结果：起好了；取不到（断网、连接断了、host 回 404，只在这个窗口算，下次触发再取）；起不来（import 求值出错、
 * `apply` 抛错、10 秒没完，带着报给 host 的诊断；`reload` 等 host 回要不要整页重载，需求 0265，报不上算不重载）；作废（起到一半
 * 被停掉、换了代，或又起了一次，结果归后来的那一次）。
 */
export type PageLoadOutcome =
  | 'started'
  | 'unreachable'
  | 'superseded'
  | { readonly failed: PluginDiagnosticInfo; readonly reload: Promise<boolean> };

/** 起到 `apply` 有了结果的那一段：没有「取不到」。 */
type StartOutcome = Exclude<PageLoadOutcome, 'unreachable'>;

/** 入口模块的形状：第 2 版只导出 `apply`，ctx 成员在它之前都挂好了（需求 0250、0252）。 */
interface PageModule {
  readonly apply: (ctx: Context) => unknown;
}

/** import 上的入口，和撤掉它那份样式的函数（没有样式时什么都不做）。 */
interface ImportedEntry {
  readonly module: PageModule;
  readonly removeStyle: () => void;
}

const NO_STYLE = (): void => undefined;

/** 正在起的一次：起哪个、第几次、入口模块、`apply` 有了结果时交给谁。 */
interface PageRun {
  readonly target: PageLoadTarget;
  readonly attempt: number;
  readonly module: PageModule;
  readonly applied: PromiseWithResolvers<StartOutcome>;
}

/** 前端部分 import 加 apply 这么久没完算起不来（设计第 4.3 节）。 */
export const START_TIMEOUT_MS = 10_000;
const MS_PER_SECOND = 1000;
// 第 2 版前端 ctx 里由内核在根上提供的成员（需求 0238「设计」第 5 条）：入口不写 inject，由加载器替它声明，cordis 才让它读；
// self、secrets、services、extensions、layers、prefs 挂在插件自己的隔离上下文上，不用声明
const KERNEL_MEMBERS = [
  'app',
  'components',
  'cardTypes',
] as const satisfies readonly (keyof PagePluginContext)[];

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** @throws 入口模块的形状不对时 */
function moduleOf(raw: unknown): PageModule {
  const apply: unknown =
    typeof raw === 'object' && raw !== null ? Reflect.get(raw, 'apply') : undefined;
  if (typeof apply !== 'function') {
    throw new TypeError('前端部分的入口要导出 apply 函数');
  }
  return { apply: (ctx) => Reflect.apply(apply, undefined, [ctx]) };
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

// 只给系统插件的 ctx 成员（需求 0265）：别的插件调就抛，跟门面核 allow 回的一样
function onlyForSystem(member: string, id: string): RemoteError {
  return new RemoteError({
    code: 'PERMISSION_DENIED',
    message: `${member} 只给系统插件：插件 ${id} 没有这项权限`,
  });
}

const NO_SECRETS_ON_PAGE = '前端部分没有 ctx.secrets：密钥只在后台部分存取';
// 不是插件在用密钥、而是别的代码顺手碰一下的：`await`、`JSON.stringify` 会读这两个，放行，别让它们抛
const PASS_THROUGH_PROPERTIES: ReadonlySet<string> = new Set(['then', 'toJSON']);

/**
 * 前端部分的 `ctx.secrets`（需求 0248）：类型上就没有（sdk 的 `PagePluginContext`），运行时读 `put`、`resolve` 这些都抛
 * 一句中文。不挂的话 cordis 也会抛，可只说 cannot get property，看不出为什么。符号属性放行：cordis 取服务时要查它上面的
 * 标记，`util.inspect` 也只读符号。
 */
const PAGE_SECRETS: unknown = new Proxy(Object.freeze({}), {
  get(_target, property) {
    const isPassThrough = typeof property === 'symbol' || PASS_THROUGH_PROPERTIES.has(property);
    if (isPassThrough) {
      return undefined;
    }
    throw new Error(NO_SECRETS_ON_PAGE);
  },
});

/**
 * 页面的插件加载器（需求 0242、0250，方案第 1.1 节的 `PageLoader`）：触发器叫它时才起一个插件的前端部分——先同源取一次
 * `page.js`，取不到只在这个窗口算；取得到再载样式（包里有的话）、import、建 fiber、跑 `apply`，10 秒没完算起不来；结果经 `reportPageStart`
 * 报给 host（取不到的不报）。每个插件一个外层 fiber，里面隔离出这个插件自己的 `self`、`services`、`extensions`，身份记进插件表。一个插件
 * 起不来只有它不起。
 */
export class PageLoader {
  private readonly home: Context;
  private readonly options: PageLoaderOptions;
  private readonly loaded = new Map<string, Fiber>();
  // 每个插件每次起领一个号；超时、停掉、换代时换号。迟到的 import、apply 结果号对不上就作废：不建 fiber、不报给 host
  private readonly attempts = new Map<string, number>();

  constructor(ctx: Context, options: PageLoaderOptions) {
    this.home = ctx;
    this.options = options;
  }

  /** 起一个插件的前端部分，等到结果。同一个插件再起一次，前一次就作废。 */
  async load(target: PageLoadTarget): Promise<PageLoadOutcome> {
    const { entry, entryModule } = target;
    const attempt = this.nextAttempt(entry.id);
    if ('url' in entryModule && !(await this.options.isReachable(entryModule.url))) {
      this.home.logger('plugins').warn(`插件 ${entry.id} 的前端部分这会儿取不到，下次再取`);
      return 'unreachable';
    }
    const timeout = Promise.withResolvers<'timed-out'>();
    const cancelTimeout = this.options.afterDelay(START_TIMEOUT_MS, () =>
      timeout.resolve('timed-out'),
    );
    const result = await Promise.race([this.start(target, attempt), timeout.promise]);
    cancelTimeout();
    if (result !== 'timed-out') {
      return result;
    }
    if (!this.isCurrent(entry.id, attempt)) {
      return 'superseded';
    }
    // 不等它停完：apply 卡住时撤 fiber 也会一直等它；unload 换了号，还在 import 的回来以后不再起
    this.unload(entry.id).catch((error: unknown) =>
      this.home.logger('plugins').error(`插件 ${entry.id} 没停干净`, error),
    );
    const failed = { code: 'start-timeout', params: { seconds: START_TIMEOUT_MS / MS_PER_SECOND } };
    return { failed, reload: this.report(target, failed) };
  }

  /** 停掉一个插件在这个窗口里跑的那一代，正在起的那一次作废；没起过的不算错。 */
  async unload(id: string): Promise<void> {
    this.cancel(id);
    await this.disposeLoaded(id);
  }

  /**
   * 只作废正在起的那一次（需求 0255）：换号，迟到的 import、`apply` 结果不再起、不报；已经起着的那一代不停，新一代起的时候
   * 自己停掉它。
   */
  cancel(id: string): void {
    this.nextAttempt(id);
  }

  private nextAttempt(id: string): number {
    const attempt = (this.attempts.get(id) ?? 0) + 1;
    this.attempts.set(id, attempt);
    return attempt;
  }

  private isCurrent(id: string, attempt: number): boolean {
    return this.attempts.get(id) === attempt;
  }

  private async disposeLoaded(id: string): Promise<void> {
    const fiber = this.loaded.get(id);
    this.loaded.delete(id);
    await fiber?.dispose();
  }

  private async start(target: PageLoadTarget, attempt: number): Promise<StartOutcome> {
    const { entry, entryModule } = target;
    let imported: ImportedEntry;
    try {
      imported = await this.importEntry(entryModule);
    } catch (error) {
      if (!this.isCurrent(entry.id, attempt)) {
        return 'superseded';
      }
      this.home.logger('plugins').error(`插件 ${entry.id} 的前端部分没加载上`, error);
      const failed = { code: 'load-failed', params: { message: messageOf(error) } };
      return { failed, reload: this.report(target, failed) };
    }
    const { module, removeStyle } = imported;
    if (!this.isCurrent(entry.id, attempt)) {
      removeStyle();
      return 'superseded';
    }
    // 同一个插件已经起着的那一代先停掉，不留没人管的 fiber；它那份样式跟着它撤，新一代的已经载好了
    await this.disposeLoaded(entry.id);
    // 停旧的那一下 await 里也可能被停掉、换号
    if (!this.isCurrent(entry.id, attempt)) {
      removeStyle();
      return 'superseded';
    }
    const applied = Promise.withResolvers<StartOutcome>();
    const fiber = this.home.plugin({
      name: entry.id,
      apply: (outer: Context) => {
        // 身份挂在真的 fiber 上：plugin() 返回的是包了一层 then 的对象，登记表从调用方往上找到的是这个
        this.options.pluginTable.attach(outer.fiber, pluginIdentityOf(entry));
        // 样式跟着这一代走：插件停了、崩了、换代都撤
        effectOnFiber(outer, () => removeStyle, { label: 'page.css', logName: 'plugins' });
        // 内核的提供方表、窗口层的登记表也隔开：插件只能经 ctx.services 拿门面、经 ctx.layers 挂根（需求 0265）
        const scope = outer
          .isolate('self')
          .isolate('secrets')
          .isolate('services')
          .isolate('extensions')
          .isolate('layers')
          .isolate('prefs')
          .isolate('testing')
          .isolate('shellServices')
          .isolate('windowLayers');
        scope.provide('self', selfOf(entry));
        scope.provide('secrets', PAGE_SECRETS);
        scope.provide('layers', this.layersOf(outer, entry));
        scope.provide('prefs', this.options.prefsOf(entry.id));
        // 没有测试接口表时也要提供（值是 undefined）：没提供的成员 cordis 一读就抛
        scope.provide('testing', this.testingOf(outer, entry));
        this.options.services.mount(scope, entry.id);
        mountExtensions(scope, this.options.extensions, () => {
          const current = this.options.pluginTable.entryOf(entry.id);
          return current === undefined ? undefined : rulePluginOf(current.entry);
        });
        scope.plugin({
          name: entry.id,
          inject: [...KERNEL_MEMBERS],
          apply: (ctx: Context) => this.applyModule({ target, attempt, module, applied }, ctx),
        });
      },
    });
    this.loaded.set(entry.id, fiber);
    return applied.promise;
  }

  /**
   * import 入口（需求 0269）：包里有样式的先载样式、等它载完，入口模块求值、`apply` 画第一帧时样式已经在了；入口没 import 上就把
   * 样式撤掉。
   * @throws 样式载不进、入口取不到或求值出错、形状不对时
   */
  private async importEntry(entryModule: PageLoadTarget['entryModule']): Promise<ImportedEntry> {
    if (!('url' in entryModule)) {
      return { module: moduleOf(await entryModule.load()), removeStyle: NO_STYLE };
    }
    const removeStyle =
      entryModule.styleUrl === undefined
        ? NO_STYLE
        : await this.options.loadStyle(entryModule.styleUrl);
    try {
      return { module: moduleOf(await this.options.importModule(entryModule.url)), removeStyle };
    } catch (error) {
      removeStyle();
      throw error;
    }
  }

  // 插件的 ctx.testing（需求 0284）：交的接口记在插件的 fiber 上，插件停了（含超时作废）跟着撤
  private testingOf(outer: Context, entry: RegistryEntry): PluginTesting | undefined {
    const apis = this.options.testing;
    if (apis === undefined) {
      return undefined;
    }
    return {
      expose: (api) =>
        effectOnFiber(outer, () => apis.expose(entry.id, api), {
          label: 'testing.expose',
          logName: 'plugins',
        }),
    };
  }

  // 系统插件的 ctx.layers（需求 0265）：挂的根记在插件的 fiber 上，插件停了（含超时作废）跟着撤；种类每次调用时按这一代的插件核
  private layersOf(outer: Context, entry: RegistryEntry): LayerMount {
    const assertSystem = (member: string): void => {
      const kind = this.options.pluginTable.entryOf(entry.id)?.entry.kind;
      if (kind !== 'system') {
        throw onlyForSystem(member, entry.id);
      }
    };
    return {
      mount: (layer, render) => {
        assertSystem('ctx.layers.mount');
        const layers = this.options.layers();
        if (layers === undefined) {
          throw new RemoteError({ code: 'UNAVAILABLE', message: '工作台还没起来，没有窗口层' });
        }
        return effectOnFiber(outer, () => layers.mount(layer, entry.id, render), {
          label: 'layers.mount',
          logName: 'plugins',
        });
      },
      reportFirstFrame: () => {
        assertSystem('ctx.layers.reportFirstFrame');
        this.options.onFirstFrame(entry);
      },
    };
  }

  // 包一层 apply：知道它起好了还是抛错了，插件自己的 apply 照原样跑
  // 已经作废的那一次（超时、停掉、换代）有了结果也不报
  private applyModule(run: PageRun, ctx: Context): unknown {
    const { target, attempt, module, applied } = run;
    const isCurrent = (): boolean => this.isCurrent(target.entry.id, attempt);
    const fail = (error: unknown): never => {
      if (!isCurrent()) {
        applied.resolve('superseded');
        throw error;
      }
      const failed = { code: 'apply-failed', params: { message: messageOf(error) } };
      applied.resolve({ failed, reload: this.report(target, failed) });
      throw error;
    };
    const succeed = <Value>(value: Value): Value => {
      const isStillCurrent = isCurrent();
      if (isStillCurrent) {
        // 起好了不用等回答：报不上 report 自己记日志
        void this.report(target, undefined);
      }
      applied.resolve(isStillCurrent ? 'started' : 'superseded');
      return value;
    };
    let result: unknown;
    try {
      result = module.apply(ctx);
    } catch (error) {
      return fail(error);
    }
    if (!(result instanceof Promise)) {
      return succeed(result);
    }
    return result.then(succeed, fail);
  }

  // 报给 host 是记账，报不上（断线了、host 没这个服务）不影响插件在页面上跑，记日志就够。回 host 说的要不要整页重载（需求 0265），
  // 报不上的不重载
  private async report(
    target: PageLoadTarget,
    failed: PluginDiagnosticInfo | undefined,
  ): Promise<boolean> {
    const { hostId, entry } = target;
    const hosts = this.home.get('hosts');
    if (hosts === undefined || hostId === null) {
      return false;
    }
    const { id, version, generation } = entry;
    const outcome = failed === undefined ? ('started' as const) : { failed };
    try {
      const { reload } = await hosts
        .proxy(pluginsContract)
        .call('reportPageStart', { hostId, id, version, generation, outcome });
      return reload;
    } catch (error) {
      this.home.logger('plugins').warn(`插件 ${id} 起没起好没报给 host`, error);
      return false;
    }
  }
}
