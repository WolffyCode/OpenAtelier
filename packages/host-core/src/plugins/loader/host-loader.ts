import { PLUGIN_MAX_FAILURES, type PluginDiagnostic } from '@openatelier/sdk';
import type { Context, Fiber, Logger } from 'cordis';
import type { HostTimers } from '../../timers.ts';
import { messageOf } from '../../remote/errors.ts';
import { ServiceNotOwnedError } from '../service-ownership.ts';

/** 后台部分这会儿在哪一步。`starting` 是在加载模块、等 `apply` 跑完。 */
export type HostLoaderPhase = 'stopped' | 'starting' | 'running' | 'waiting' | 'failed';

/** 后台部分现在的样子，插件服务据此报状态。 */
export interface HostLoaderSnapshot {
  readonly phase: HostLoaderPhase;
  /** 连着失败了几次；起好跑满一分钟、停掉都清零。 */
  readonly failures: number;
  readonly diagnostics: readonly PluginDiagnostic[];
}

/**
 * 一次 {@link HostLoader.load} 的结果：起好了（`running`，或者旧写法的入口在等它 `inject` 的服务）；这一次没起来（之后照退避
 * 重起，连着失败到了次数再交 `onFailed`）；还没有结果就被停掉了。
 */
export type LoadOutcome =
  | { readonly kind: 'started' }
  | { readonly kind: 'failed'; readonly problem: PluginDiagnostic }
  | { readonly kind: 'stopped' };

/** 起一个插件后台部分要的东西。 */
export interface HostLoaderParts {
  readonly id: string;
  /** 装这个插件的上下文：里面已经挂好它的 ctx 成员（`self` 等）。 */
  readonly scope: Context;
  /** import 版本目录里的 `host.js`（带代数）。 */
  readonly load: () => Promise<unknown>;
  readonly timers: HostTimers;
  readonly logger: Logger;
  /** 状态、失败次数、诊断变了就调。 */
  readonly onChange: () => void;
  /** 每次起好（包括退避重起起好）时调：交给触发器计 90 秒转正。 */
  readonly onStarted: () => void;
  /** 连着失败到了次数、不再自动重起时调（起好以后又连着出错也算）：交给触发器判起不来。 */
  readonly onFailed: (problem: PluginDiagnostic) => void;
}

/**
 * 后台部分的入口：第 2 版只导出 `apply`，ctx 成员在它之前都挂好了；测试夹具还是旧写法、自己导出 `inject`（cordis 等这些服务
 * 来了才 `apply`），K6 把夹具换成新写法时删掉这条读法（需求 0238「旧东西由谁删」）。
 */
interface HostPluginModule {
  readonly inject: readonly string[] | Readonly<Record<string, unknown>>;
  readonly apply: (ctx: Context) => unknown;
}

// 连着失败 `PLUGIN_MAX_FAILURES` 次（3 次）停下；两次之间等 1 秒、2 秒（需求 0107「已定的默认」）
const RETRY_BASE_MS = 1000;
const RETRY_GROWTH = 2;
// 起好以后跑满这么久，失败次数清零：照启动器重启 host 的做法
const STABLE_RUN_MS = 60_000;
// 一次起：import 加 apply 这么久没完算失败（设计第 4.3 节）
const START_TIMEOUT_MS = 30_000;
const MS_PER_SECOND = 1000;

function isStringArray(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function isPlainObject(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * 认出后台部分的模块。
 * @throws 没导出 `apply` 函数、导出的 `inject` 不是服务名的数组或 cordis 的写法时
 */
function hostModuleOf(loaded: unknown): HostPluginModule {
  if (!isPlainObject(loaded)) {
    throw new Error('后台部分的入口要导出 apply');
  }
  const { inject, apply } = loaded;
  if (typeof apply !== 'function') {
    throw new Error('后台部分的入口没有导出 apply 函数');
  }
  if (inject === undefined) {
    return { inject: [], apply: (ctx) => Reflect.apply(apply, undefined, [ctx]) };
  }
  if (!isStringArray(inject) && !isPlainObject(inject)) {
    throw new Error('后台部分的入口导出的 inject 要是服务名的数组');
  }
  return { inject, apply: (ctx) => Reflect.apply(apply, undefined, [ctx]) };
}

// cordis 的 inject 有两种写法：名字的数组，或者 { 名字: { required: false } }；只有必需的才会挡住 apply
function requiredServicesOf(inject: HostPluginModule['inject']): string[] {
  if (isStringArray(inject)) {
    return [...inject];
  }
  return Object.entries(inject)
    .filter(([, options]) => !(isPlainObject(options) && options['required'] === false))
    .map(([name]) => name);
}

function diagnosticOfFailure(error: unknown): PluginDiagnostic {
  if (error instanceof ServiceNotOwnedError) {
    return { code: 'service-not-owned', params: { service: error.service } };
  }
  return { code: 'apply-failed', params: { message: messageOf(error) } };
}

const TIMED_OUT: PluginDiagnostic = {
  code: 'start-timeout',
  params: { seconds: START_TIMEOUT_MS / MS_PER_SECOND },
};

/**
 * 一个插件后台部分的装载器（需求 0107、0250，方案第 1.1 节的 `HostLoader`）：装进它自己的上下文、出错只坏它自己、按退避
 * 自动重起；一次起（import 加 `apply`）30 秒没完算失败；连着失败 3 次交给 `onFailed`。起、停排成一队，一次只做一件。
 * 什么时候起由触发器（`HostActivator`）定，这里只管怎么起。
 */
export class HostLoader {
  private readonly parts: HostLoaderParts;
  private phase: HostLoaderPhase = 'stopped';
  private failures = 0;
  private diagnostics: readonly PluginDiagnostic[] = [];
  private fiber: Fiber | undefined;
  private requiredServices: readonly string[] = [];
  // 每次要起（load、退避重起）领一个号；超时、被停掉时换号，排着的、迟到的那一次认出自己已经作废，不再建 fiber
  private attempt = 0;
  private cancelRetry: (() => void) | undefined;
  private cancelStableTimer: (() => void) | undefined;
  private pendingLoad: PromiseWithResolvers<LoadOutcome> | undefined;
  // 正在起的那一次：停的时候不等它（import 卡住时最多要等 30 秒，退出只给 10 秒），直接让它作废
  private abortLaunch: (() => void) | undefined;
  private queue: Promise<void> = Promise.resolve();

  constructor(parts: HostLoaderParts) {
    this.parts = parts;
  }

  snapshot(): HostLoaderSnapshot {
    return { phase: this.phase, failures: this.failures, diagnostics: this.diagnostics };
  }

  /** 这个 fiber 是不是这个插件的后台部分（插件在里面再起的子 fiber 由调用方往上找）。 */
  owns(fiber: Fiber): boolean {
    return this.fiber === fiber;
  }

  /**
   * 起后台部分，等这一次的结果：起好、没起来、被停掉。不等退避重起：host 起来、页面要它的时候都只等这一次，别让一个起不来的
   * 插件拖慢启动（需求 0250）；重起在后台照常进行，起好了经 `onStarted`、到了次数经 `onFailed` 报。已经起好的马上回
   * `started`；正在起的等同一个结果；没起来的（在等重起、或者已经停下）回那一次的诊断，停下的要先 {@link HostLoader.unload}
   * 才能再起。
   */
  load(): Promise<LoadOutcome> {
    if (this.phase === 'running' || this.phase === 'waiting') {
      return Promise.resolve({ kind: 'started' });
    }
    const [lastProblem] = this.diagnostics;
    if (this.phase === 'failed' && lastProblem !== undefined) {
      return Promise.resolve({ kind: 'failed', problem: lastProblem });
    }
    if (this.pendingLoad !== undefined) {
      return this.pendingLoad.promise;
    }
    const pending = Promise.withResolvers<LoadOutcome>();
    this.pendingLoad = pending;
    this.scheduleLaunch();
    return pending.promise;
  }

  /** 停后台部分：撤掉 fiber，它提供的服务随之撤掉。失败次数清零；等着的 {@link HostLoader.load} 回 `stopped`。 */
  unload(): Promise<void> {
    this.attempt += 1;
    this.abortLaunch?.();
    return this.enqueue(async () => {
      await this.halt();
      this.failures = 0;
      this.diagnostics = [];
      this.update('stopped');
      this.settleLoad({ kind: 'stopped' });
    });
  }

  /** cordis 报这个 fiber 的状态变了（要的服务来了、走了，或者重新 `apply` 抛错）：重新认一遍。 */
  refresh(): void {
    this.enqueue(async () => {
      if (this.fiber !== undefined && this.phase !== 'starting') {
        await this.settle(this.fiber);
      }
    }).catch((error: unknown) => this.parts.logger.error('%s', messageOf(error)));
  }

  private enqueue(task: () => Promise<void>): Promise<void> {
    const next = this.queue.then(task);
    // 一件出错不卡住后面的：错误照样交给这次的调用方
    this.queue = next.catch(() => undefined);
    return next;
  }

  private scheduleLaunch(): void {
    this.attempt += 1;
    const attempt = this.attempt;
    this.enqueue(() => this.launch(attempt)).catch((error: unknown) =>
      this.parts.logger.error('%s', messageOf(error)),
    );
  }

  private async launch(attempt: number): Promise<void> {
    const isUnderWay = this.phase === 'running' || this.phase === 'waiting';
    if (isUnderWay || attempt !== this.attempt) {
      return;
    }
    this.cancelRetry = undefined;
    this.update('starting');
    const timeout = Promise.withResolvers<'timed-out'>();
    const cancelTimeout = this.parts.timers.schedule(
      () => timeout.resolve('timed-out'),
      START_TIMEOUT_MS,
    );
    const aborted = Promise.withResolvers<'aborted'>();
    this.abortLaunch = () => aborted.resolve('aborted');
    const result = await Promise.race([this.start(attempt), timeout.promise, aborted.promise]);
    cancelTimeout();
    this.abortLaunch = undefined;
    if (result === 'timed-out') {
      // 作废这一次：还在 import 的回来以后不建 fiber，已经在 apply 的连 fiber 一起撤掉
      this.attempt += 1;
      await this.halt();
      this.fail(TIMED_OUT);
    }
  }

  // import、建 fiber、等 apply：结果都在这里认完（失败就记失败）；超时由 launch 另算
  private async start(attempt: number): Promise<'done'> {
    let module: HostPluginModule;
    try {
      module = hostModuleOf(await this.parts.load());
    } catch (error) {
      if (attempt === this.attempt) {
        this.fail({ code: 'load-failed', params: { message: messageOf(error) } });
      }
      return 'done';
    }
    if (attempt !== this.attempt) {
      return 'done';
    }
    this.requiredServices = requiredServicesOf(module.inject);
    const started = this.parts.scope.plugin({
      name: this.parts.id,
      inject: module.inject,
      apply: module.apply,
    });
    // cordis 的 plugin() 返回的是在 fiber 外面再包一层、能直接 await 的对象，跟插件上下文里的 ctx.fiber 不是同一个；
    // 认归属、认状态变化都按 ctx.fiber 比，所以记里面那个
    this.fiber = started.ctx.fiber;
    await this.settle(this.fiber);
    return 'done';
  }

  // `await` 只在 apply 抛错时失败；没抛错时要的服务都在就是起好了，缺了就还在等
  private async settle(fiber: Fiber): Promise<void> {
    try {
      await fiber.await();
    } catch (error) {
      if (this.fiber !== fiber) {
        return;
      }
      await this.halt();
      this.fail(diagnosticOfFailure(error));
      return;
    }
    if (this.fiber !== fiber) {
      return;
    }
    // cordis 每报一次状态变化都会再认一遍：只有从没起好变成起好才算一次「起好」
    const hasStartedBefore = this.phase === 'running' || this.phase === 'waiting';
    const waiting = this.waitingDiagnostics();
    if (waiting.length > 0) {
      this.cancelStableTimer?.();
      this.diagnostics = waiting;
      this.update('waiting');
      this.settleLoad({ kind: 'started' });
      this.reportStarted(hasStartedBefore);
      return;
    }
    this.diagnostics = [];
    this.update('running');
    this.settleLoad({ kind: 'started' });
    this.reportStarted(hasStartedBefore);
    this.cancelStableTimer?.();
    this.cancelStableTimer = this.parts.timers.schedule(() => {
      this.failures = 0;
      this.parts.onChange();
    }, STABLE_RUN_MS);
  }

  // 只有旧写法的入口会等服务：它 inject 的、现在没人提供的
  private waitingDiagnostics(): PluginDiagnostic[] {
    const absent = this.requiredServices.filter((name) => this.parts.scope.get(name) === undefined);
    if (absent.length === 0) {
      return [];
    }
    return [{ code: 'waiting-for-service', params: { services: absent.join(', ') } }];
  }

  private fail(diagnostic: PluginDiagnostic): void {
    this.failures += 1;
    this.diagnostics = [diagnostic];
    this.parts.logger.warn(
      '插件 %s 的后台部分第 %d 次失败：%s',
      this.parts.id,
      this.failures,
      JSON.stringify(diagnostic),
    );
    this.update('failed');
    this.settleLoad({ kind: 'failed', problem: diagnostic });
    if (this.failures >= PLUGIN_MAX_FAILURES) {
      this.parts.onFailed(diagnostic);
      return;
    }
    const delay = RETRY_BASE_MS * RETRY_GROWTH ** (this.failures - 1);
    this.cancelRetry = this.parts.timers.schedule(() => {
      this.scheduleLaunch();
    }, delay);
  }

  private reportStarted(hasStartedBefore: boolean): void {
    if (!hasStartedBefore) {
      this.parts.onStarted();
    }
  }

  private settleLoad(outcome: LoadOutcome): void {
    this.pendingLoad?.resolve(outcome);
    this.pendingLoad = undefined;
  }

  private async halt(): Promise<void> {
    this.cancelRetry?.();
    this.cancelRetry = undefined;
    this.cancelStableTimer?.();
    this.cancelStableTimer = undefined;
    const fiber = this.fiber;
    this.fiber = undefined;
    await fiber?.dispose();
  }

  private update(phase: HostLoaderPhase): void {
    this.phase = phase;
    this.parts.onChange();
  }
}
