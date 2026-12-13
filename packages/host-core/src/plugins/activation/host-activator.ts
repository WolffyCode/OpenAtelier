import {
  STARTUP_CONDITION,
  type pluginsContract,
  type PluginDiagnosticInfo,
  type PluginId,
} from '@openatelier/protocol';
import type { Logger } from 'cordis';
import type { z } from 'zod';
import type { HostTimers } from '../../timers.ts';
import type { LoadOutcome } from '../loader/host-loader.ts';
import type { StoreEvent } from '../store/installed-record.ts';
import type { StoreChange } from '../store/plugin-store.ts';

/** 页面经 `reportPageStart` 报来的一次结果。 */
export type PageStartReport = z.output<typeof pluginsContract.methods.reportPageStart.input>;

/** 一个插件现在登记着的那一代。 */
export interface ActivationTarget {
  readonly version: string;
  readonly generation: number;
  readonly hasHostPart: boolean;
}

/** 触发器要插件服务做的事：认现在登记着哪一代、起后台部分、按状态机换版本或撤掉。 */
export interface ActivationRuntime {
  /** 现在登记着、该跑的那一代；没登记（停用了、被安全模式挡着）是 undefined。 */
  targetOf(id: PluginId): ActivationTarget | undefined;
  /** 起它的后台部分，等第一个结果。 */
  load(id: PluginId): Promise<LoadOutcome>;
  /** 这一代的后台部分是不是还在跑（试用满 90 秒时核）。 */
  isRunning(id: PluginId, generation: number): boolean;
  /** 换成插件仓里的另一版（系统插件起不来、换回上一版），换一个代数重新登记，不起。 */
  switchVersion(id: PluginId, version: string): Promise<void>;
  /** 停掉、撤掉登记（自定义插件起不来、停用了）。 */
  withdraw(id: PluginId): Promise<void>;
}

/** 建触发器要的东西。 */
interface HostActivatorParts {
  readonly runtime: ActivationRuntime;
  /** 后台部分认这个条件的插件，见 `HostRegistrar.idsFor`。 */
  readonly idsFor: (condition: string) => readonly PluginId[];
  /**
   * 往 `installed.json` 记事件（`PluginStore.apply`，带上数据位置）。插件仓这次读不出时没有：试用、转正、起不来只记日志。
   * 仓库插件不在 `installed.json` 里，记了也什么都不改。
   */
  readonly record: ((events: readonly StoreEvent[]) => Promise<StoreChange>) | undefined;
  readonly timers: HostTimers;
  readonly logger: Logger;
  /** 这个插件转正只看页面（界面系统插件，需求 0265）：后台部分起好了也不计 90 秒，等页面报起好、画布报第一帧。 */
  readonly isProvenByPage: (id: PluginId) => boolean;
  /** 页面头一回报这一代的前端部分起好了（需求 0298）：插件列表里只有前端的插件这时从「已登记」变成在用。 */
  readonly onPageStarted: (id: PluginId) => void;
}

// 后台部分第一次跑这一版，撑过这么久才转正（设计第 10.6 节，跟软件「新版 90 秒内报起好」同一个时长）
const TRIAL_MS = 90_000;

/**
 * host 这一侧的触发器（需求 0250，方案第 1.1 节的 `HostActivator`，设计第 4、10.6 节）：`startup`、`extension:<口子>`、页面要
 * （`activate`）三种条件；同一个插件同一时刻只触发一次，触发过的不再触发，直到它被停掉、换版本。这一版没转正的先在
 * `installed.json` 记「试用中」再起，撑过 90 秒、这一代还在跑就转正；起不来按状态机第 6 条换回上一版或停用。页面报的前端部分
 * 结果记第 5、6 条。host 正常退出时先删掉所有「试用中」（第 7 条），再由插件服务停插件。
 */
export class HostActivator {
  private readonly parts: HostActivatorParts;
  private readonly activations = new Map<PluginId, Promise<void>>();
  // 页面报过这一代前端部分起好了的（需求 0298）；停掉、换版本时跟触发过的一起忘掉
  private readonly pageStarted = new Set<PluginId>();
  private readonly trialTimers = new Map<PluginId, () => void>();
  // 这一次触发记下的「试用中」：起好（可能是退避重起才起好）时从这里认要不要计 90 秒
  private readonly trials = new Map<
    PluginId,
    { readonly version: string; readonly generation: number }
  >();

  constructor(parts: HostActivatorParts) {
    this.parts = parts;
  }

  /** 触发认这个条件的插件的后台部分，等它们都有了结果；单个插件起不来不抛。 */
  async trigger(condition: string): Promise<void> {
    await Promise.all(this.parts.idsFor(condition).map((id) => this.activate(id)));
  }

  /** host 起好以后：触发系统插件的后台部分。 */
  triggerStartup(): Promise<void> {
    return this.trigger(STARTUP_CONDITION);
  }

  /**
   * 触发一个插件的后台部分（页面要、口子被查）：没登记、没有后台部分的什么都不做；在起的等同一个结果；起过的马上回。
   */
  activate(id: PluginId): Promise<void> {
    const existing = this.activations.get(id);
    if (existing !== undefined) {
      return existing;
    }
    // 没登记（停用了、被安全模式挡着）、没有后台部分的不记成触发过：登记上以后照样能触发
    const target = this.parts.runtime.targetOf(id);
    if (target === undefined || !target.hasHostPart) {
      return Promise.resolve();
    }
    const activation = this.run(id, target);
    this.activations.set(id, activation);
    return activation;
  }

  /** 忘掉这个插件触发过、前端起好过：它被停掉、换了版本，下次触发重新起，前端也要重新报。 */
  forget(id: PluginId): void {
    this.activations.delete(id);
    this.pageStarted.delete(id);
    this.trials.delete(id);
    this.trialTimers.get(id)?.();
    this.trialTimers.delete(id);
  }

  /**
   * 后台部分起好了（第一次起、或者退避重起才起好）：这一代在试用中、还没开始计，就从现在计 90 秒（第 4 条）。界面系统插件
   * 不计：转正只看页面（需求 0265）。
   */
  handleStarted(id: PluginId, generation: number): void {
    const trial = this.trials.get(id);
    const isCounting = this.trialTimers.has(id);
    const isWaitingForPage = this.parts.isProvenByPage(id);
    if (trial === undefined || trial.generation !== generation || isCounting || isWaitingForPage) {
      return;
    }
    this.scheduleTrialPass(id, trial.version, generation);
  }

  /** 后台部分触发过（起好、在起、起不来）的插件。 */
  isActivated(id: PluginId): boolean {
    return this.activations.has(id);
  }

  /**
   * 页面报过这一代前端部分起好了的插件（需求 0298）。只有前端的插件从不经后台触发（`activate` 对它们什么都不做），在不在用只能
   * 看这个；跟「后台触发过」分开记：换代时只把后台触发过的接着起，不因为前端起好过就去起后台部分。
   */
  isPageStarted(id: PluginId): boolean {
    return this.pageStarted.has(id);
  }

  /** 后台部分连着失败到了次数（起的时候、起好以后都算）：按状态机第 6 条判起不来。 */
  async handleFailure(id: PluginId, problem: PluginDiagnosticInfo): Promise<void> {
    const target = this.parts.runtime.targetOf(id);
    if (target === undefined) {
      return;
    }
    await this.fail(id, target.version, problem);
  }

  /**
   * 页面报这一代前端部分在一个窗口里起没起好（设计第 10.6 节）：起好了、这一版只有前端部分，记转正（第 5 条）；起不来照
   * 第 6 条。不是现在登记着的这一版这一代的报告不理。界面系统插件转正看页面（需求 0265）：`shouldProveVersion` 由版本组给，
   * 画布起好了还不算、等第一帧，别的起好了就算，不看后台的 90 秒。
   */
  async notePageStart(report: PageStartReport, shouldProveVersion?: boolean): Promise<void> {
    const { id, version, generation, outcome } = report;
    const target = this.parts.runtime.targetOf(id);
    const isCurrent = target?.version === version && target.generation === generation;
    if (target === undefined || !isCurrent) {
      return;
    }
    if (outcome !== 'started') {
      this.parts.logger.warn(
        '插件 %s %s 的前端部分起不来：%s',
        id,
        version,
        JSON.stringify(outcome.failed),
      );
      await this.fail(id, version, outcome.failed);
      return;
    }
    if (!this.pageStarted.has(id)) {
      this.pageStarted.add(id);
      this.parts.onPageStarted(id);
    }
    if (shouldProveVersion ?? !target.hasHostPart) {
      await this.record([{ type: 'page-started', id, version }]);
    }
  }

  /**
   * host 正常退出、停插件之前调：先删掉所有「试用中」写好（设计第 10.6 节第 7 条），再停。顺序不能反：停不下来的插件会让
   * 删 `trial` 跑不到，下次启动被误判成崩在试用中。写不了只记日志，照样往下停。
   */
  async prepareToStop(): Promise<void> {
    for (const cancel of this.trialTimers.values()) {
      cancel();
    }
    this.trialTimers.clear();
    this.trials.clear();
    await this.record([{ type: 'host-stopping' }]);
  }

  private async run(id: PluginId, target: ActivationTarget): Promise<void> {
    const { runtime } = this.parts;
    const { version, generation } = target;
    // 先写 trial 再 import（第 2 条）：import 时就崩了，下次启动才认得出来。已转正的、仓库插件状态机不改
    const change = await this.record([
      { type: 'trial-started', id, version, generation, at: this.now() },
    ]);
    const trial = change?.state.plugins[id]?.trial;
    const isOnTrial = trial?.version === version && trial.generation === generation;
    if (isOnTrial) {
      this.trials.set(id, { version, generation });
    }
    // 只等这一次的结果；起好由 onStarted 交给 handleStarted 计 90 秒，连着失败到了次数由 onFailed 交给 handleFailure
    await runtime.load(id);
  }

  private scheduleTrialPass(id: PluginId, version: string, generation: number): void {
    const cancel = this.parts.timers.schedule(() => {
      this.trialTimers.delete(id);
      this.trials.delete(id);
      if (!this.parts.runtime.isRunning(id, generation)) {
        return;
      }
      this.record([{ type: 'trial-passed', id, version }]).catch((error: unknown) =>
        this.parts.logger.error('插件 %s 转正没记上：%s', id, String(error)),
      );
    }, TRIAL_MS);
    this.trialTimers.set(id, cancel);
  }

  // 第 6 条：系统插件换回上一版再起，自定义插件停用、撤掉；插件仓里没有的（仓库插件）只记日志
  private async fail(id: PluginId, version: string, problem: PluginDiagnosticInfo): Promise<void> {
    this.trials.delete(id);
    this.trialTimers.get(id)?.();
    this.trialTimers.delete(id);
    const change = await this.record([{ type: 'failed', id, version, problem, at: this.now() }]);
    for (const effect of change?.runtimeEffects ?? []) {
      if (effect.type === 'stop') {
        this.parts.logger.warn('插件 %s %s 起不来，停用了', id, version);
        this.forget(id);
        await this.parts.runtime.withdraw(id);
      } else if (effect.type === 'start') {
        this.parts.logger.warn('插件 %s %s 起不来，换回 %s', id, version, effect.version);
        this.forget(id);
        await this.parts.runtime.switchVersion(id, effect.version);
        await this.activateIfStartup(id);
      }
    }
  }

  /** 刚换上、换回来的那一版：启动就跑的（系统插件）马上起，别的等触发。 */
  async activateIfStartup(id: PluginId): Promise<void> {
    if (this.parts.idsFor(STARTUP_CONDITION).includes(id)) {
      await this.activate(id);
    }
  }

  // 记不上（插件仓读不出、写不了）不让触发失败：记日志，照样起停
  private async record(events: readonly StoreEvent[]): Promise<StoreChange | undefined> {
    const { record } = this.parts;
    if (record === undefined) {
      return undefined;
    }
    try {
      return await record(events);
    } catch (error) {
      this.parts.logger.error(
        '插件仓没记上 %s：%s',
        events.map(({ type }) => type).join('、'),
        String(error),
      );
      return undefined;
    }
  }

  private now(): string {
    return new Date(this.parts.timers.now()).toISOString();
  }
}
