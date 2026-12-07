import { isPluginServiceName, PLUGIN_MAX_FAILURES, type PluginDiagnostic } from '@openatelier/sdk';
import type { Context, Fiber, Logger } from 'cordis';
import type { HostTimers } from '../timers.ts';
import { ServiceNotOwnedError } from './service-ownership.ts';

/** 后台半这会儿在哪一步。`starting` 是在加载模块、等 `apply` 跑完。 */
export type HostHalfPhase = 'stopped' | 'starting' | 'running' | 'waiting' | 'failed';

/** 后台半现在的样子，插件服务据此报状态。 */
export interface HostHalfSnapshot {
  readonly phase: HostHalfPhase;
  /** 连着失败了几次；起好跑满一分钟、`reload`、重新启用都清零。 */
  readonly failures: number;
  readonly diagnostics: readonly PluginDiagnostic[];
}

/** 起一个插件后台半要的东西。 */
export interface HostHalfParts {
  readonly id: string;
  /** 装这个插件的上下文：里面已经有它自己的 `ctx.self`。 */
  readonly scope: Context;
  readonly load: () => Promise<unknown>;
  readonly timers: HostTimers;
  readonly logger: Logger;
  /** 状态、失败次数、诊断变了就调。 */
  readonly onChange: () => void;
}

/** 插件后台半的模块：只认 `inject` 和 `apply`（插件机制设计第 3.2 节）。 */
interface HostPluginModule {
  readonly inject: readonly string[] | Readonly<Record<string, unknown>>;
  readonly apply: (ctx: Context) => unknown;
}

// 连着失败 `PLUGIN_MAX_FAILURES` 次（3 次）停下；两次之间等 1 秒、2 秒（需求 0107「已定的默认」）
const RETRY_BASE_MS = 1000;
const RETRY_GROWTH = 2;
// 起好以后跑满这么久，失败次数清零：照启动器重启 host 的做法
const STABLE_RUN_MS = 60_000;

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isStringArray(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function isPlainObject(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * 认出后台半的模块。
 * @throws 不是 `{ inject, apply }` 的样子时
 */
function hostModuleOf(loaded: unknown): HostPluginModule {
  if (!isPlainObject(loaded)) {
    throw new Error('后台半的入口要导出 inject 和 apply');
  }
  const { inject, apply } = loaded;
  if (typeof apply !== 'function') {
    throw new Error('后台半的入口没有导出 apply 函数');
  }
  const isInjectList = isStringArray(inject) || isPlainObject(inject);
  if (!isInjectList) {
    throw new Error('后台半的入口要导出 inject：服务名的数组');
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

/**
 * 一个插件的后台半：装进它自己的上下文、出错只坏它自己、按退避自动重起（需求 0107）。起、停、重新加载排成一队，
 * 一次只做一件。
 */
export class HostHalf {
  private readonly parts: HostHalfParts;
  private phase: HostHalfPhase = 'stopped';
  private failures = 0;
  private diagnostics: readonly PluginDiagnostic[] = [];
  private fiber: Fiber | undefined;
  private requiredServices: readonly string[] = [];
  private cancelRetry: (() => void) | undefined;
  private cancelStableTimer: (() => void) | undefined;
  private queue: Promise<void> = Promise.resolve();

  constructor(parts: HostHalfParts) {
    this.parts = parts;
  }

  snapshot(): HostHalfSnapshot {
    return { phase: this.phase, failures: this.failures, diagnostics: this.diagnostics };
  }

  /** 这个 fiber 是不是这个插件的后台半（插件在里面再起的子 fiber 由调用方往上找）。 */
  owns(fiber: Fiber): boolean {
    return this.fiber === fiber;
  }

  /** 起后台半；已经在跑、在起、在等服务的不动。连着失败停下的也不动，要 {@link HostHalf.reload}。 */
  start(): Promise<void> {
    return this.enqueue(async () => {
      if (this.phase !== 'stopped') {
        return;
      }
      await this.launch();
    });
  }

  /** 停后台半：撤掉 fiber，它提供的服务随之撤掉。失败次数清零。 */
  stop(): Promise<void> {
    return this.enqueue(async () => {
      await this.halt();
      this.failures = 0;
      this.diagnostics = [];
      this.update('stopped');
    });
  }

  /** 失败次数清零，停掉再起。 */
  reload(): Promise<void> {
    return this.enqueue(async () => {
      await this.halt();
      this.failures = 0;
      await this.launch();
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

  private async launch(): Promise<void> {
    this.update('starting');
    let module: HostPluginModule;
    try {
      module = hostModuleOf(await this.parts.load());
    } catch (error) {
      this.fail({ code: 'load-failed', params: { message: messageOf(error) } });
      return;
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
  }

  // `await` 只在 apply 抛错时失败；没抛错时要的服务都在就是起好了，缺了就还在等
  private async settle(fiber: Fiber): Promise<void> {
    try {
      await fiber.await();
    } catch (error) {
      await this.halt();
      this.fail(diagnosticOfFailure(error));
      return;
    }
    const waiting = this.waitingDiagnostics();
    if (waiting.length > 0) {
      this.cancelStableTimer?.();
      this.diagnostics = waiting;
      this.update('waiting');
      return;
    }
    this.diagnostics = [];
    this.update('running');
    this.cancelStableTimer?.();
    this.cancelStableTimer = this.parts.timers.schedule(() => {
      this.failures = 0;
      this.parts.onChange();
    }, STABLE_RUN_MS);
  }

  // 表里没有的服务是这个软件没有（可能要更新软件）；表里有、现在没人提供的是在等
  private waitingDiagnostics(): PluginDiagnostic[] {
    const absent = this.requiredServices.filter((name) => this.parts.scope.get(name) === undefined);
    const unknown = absent.filter((name) => !isPluginServiceName(name));
    const pending = absent.filter((name) => isPluginServiceName(name));
    const diagnostics: PluginDiagnostic[] = unknown.map((service) => ({
      code: 'missing-service',
      params: { service },
    }));
    if (pending.length > 0) {
      diagnostics.push({ code: 'waiting-for-service', params: { services: pending.join(', ') } });
    }
    return diagnostics;
  }

  private fail(diagnostic: PluginDiagnostic): void {
    this.failures += 1;
    this.diagnostics = [diagnostic];
    this.parts.logger.warn(
      '插件 %s 的后台半第 %d 次失败：%s',
      this.parts.id,
      this.failures,
      JSON.stringify(diagnostic),
    );
    this.update('failed');
    if (this.failures >= PLUGIN_MAX_FAILURES) {
      return;
    }
    const delay = RETRY_BASE_MS * RETRY_GROWTH ** (this.failures - 1);
    this.cancelRetry = this.parts.timers.schedule(() => {
      this.cancelRetry = undefined;
      this.enqueue(() => this.launch()).catch((error: unknown) =>
        this.parts.logger.error('%s', messageOf(error)),
      );
    }, delay);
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

  private update(phase: HostHalfPhase): void {
    this.phase = phase;
    this.parts.onChange();
  }
}
