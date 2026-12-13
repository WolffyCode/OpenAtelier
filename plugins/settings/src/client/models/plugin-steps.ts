import type { ConfirmCard, DisplayText, PluginDiagnosticInfo, PluginList } from '@openatelier/sdk';
import { confirmStepOf, type ConfirmStepView } from './plugin-confirm.ts';

/*
 * 装、更新、导入、退回、卸载的一次操作走到哪一步（需求 0257，设置定稿第 4.4.7 节「一张居中的步骤卡」）。按操作 id 从插件
 * 列表的 `operation`、确认卡、带这个操作 id 的提示（0257 出入第 3 条）、列表里插件的版本算出来。纯函数。
 */

/**
 * 哪一种操作：市场装和更新「下载 · 核对 · 确认 · 装上 · 生效」，导入「选包 · 核对 · 确认 · 导入 · 生效」，退回、装回软件自带的
 * （需求 0271）、卸载「确认 · 换上 · 生效」。
 */
export const STEP_FLOWS = ['market', 'import', 'rollback', 'restore', 'uninstall'] as const;

/** 一种操作，见 {@link STEP_FLOWS}。 */
export type StepFlow = (typeof STEP_FLOWS)[number];

/** 步骤卡上的一步。 */
type StepName = 'pick' | 'download' | 'verify' | 'confirm' | 'swap' | 'done';

const FLOW_STEPS: Readonly<Record<StepFlow, readonly StepName[]>> = {
  market: ['download', 'verify', 'confirm', 'swap', 'done'],
  import: ['pick', 'verify', 'confirm', 'swap', 'done'],
  rollback: ['confirm', 'swap', 'done'],
  restore: ['confirm', 'swap', 'done'],
  uninstall: ['confirm', 'swap', 'done'],
};

/** 点了确认时卡上要换的一个插件：「生效」按它核，做完了「看「x」」看你点的那个。 */
export interface ConfirmedTarget {
  readonly id: string;
  readonly name: DisplayText;
  /** 换上以后的版本；卸载的是 null（不在已安装里了）。 */
  readonly version: string | null;
  readonly isAsked: boolean;
}

/** 「重试」能再发的操作：装、更新、重新装一次、退回、装回软件自带的（需求 0271）。 */
export const RETRY_ACTIONS = [
  'install',
  'update',
  'reinstall',
  'rollback',
  'restore-bundled',
] as const;

/** 没做成时「重试」再发一次的：哪种操作、哪几个（导入的没有，换一个文件重来）。 */
export interface StepRetry {
  readonly action: (typeof RETRY_ACTIONS)[number];
  readonly ids: readonly string[];
}

/** 这张步骤卡跟着的那次操作：页签点了以后记下的。 */
export interface StepTracking {
  readonly flow: StepFlow;
  /** 还没回操作 id（刚点、或导入还没点「导入」）是 null。 */
  readonly operationId: string | null;
  /** 点了确认：那时卡上要换的插件和版本（勾掉的不算），「生效」按它核。 */
  readonly confirmed: readonly ConfirmedTarget[] | null;
  /** host 回了取消成功（取消没成的不算，接着照列表显示）。 */
  readonly isCanceled: boolean;
  readonly retry: StepRetry | null;
}

/** 走到了哪一步、那一步的东西。 */
type StepPhase =
  | { readonly step: 'pick' }
  | { readonly step: 'download'; readonly progress: number | undefined }
  | { readonly step: 'verify' }
  | { readonly step: 'confirm'; readonly card: ConfirmCard }
  | { readonly step: 'swap' }
  | { readonly step: 'done' }
  | { readonly step: 'failed'; readonly problem: PluginDiagnosticInfo }
  | { readonly step: 'canceled' };

/** 步骤卡显示什么：一排步骤（做完的、正在的、没轮到的），和这一步。 */
export interface StepCardView {
  readonly flow: StepFlow;
  readonly steps: readonly StepName[];
  readonly phase: StepPhase;
  /** 正在第几步（在 `steps` 里的位置）；失败、取消时是停下的那一步。 */
  readonly currentIndex: number;
  /** 能不能取消：下载中、核对中、等确认能；换上中、做完了、失败了不能（设计第 14.3 节 P6）。 */
  readonly canCancel: boolean;
}

const PARTIAL_INSTALL = 'partial-install';
const FAILED_CODES: ReadonlySet<string> = new Set([
  'operation-failed',
  'import-rejected',
  PARTIAL_INSTALL,
]);
const SWAP_OPERATIONS: ReadonlySet<string> = new Set(['queued', 'swapping', 'reloading']);
const CANCELABLE_STEPS: ReadonlySet<StepName> = new Set(['pick', 'download', 'verify', 'confirm']);

function failureOf(list: PluginList, operationId: string): PluginDiagnosticInfo | undefined {
  const notice = list.notices.find(
    (each) => each.operationId === operationId && FAILED_CODES.has(each.problem.code),
  );
  return notice?.problem;
}

// 卡上要换的都到了：卸载的不在已安装里了，别的到了卡上的版本，也没有进行中的操作
function isApplied(list: PluginList, confirmed: readonly ConfirmedTarget[]): boolean {
  return confirmed.every(({ id, version }) => {
    const plugin = list.plugins.find((each) => each.id === id);
    const isSettled = plugin?.operation === undefined;
    return isSettled && (plugin?.version ?? null) === version;
  });
}

// 列表里还挂着这次操作的插件：下载中、核对中、排队、换上
function runningPhaseOf(list: PluginList, operationId: string): StepPhase | undefined {
  const operation = list.plugins
    .map((plugin) => plugin.operation)
    .find((each) => each?.id === operationId);
  if (operation === undefined) {
    return undefined;
  }
  if (operation.kind === 'downloading') {
    return { step: 'download', progress: operation.progress };
  }
  return SWAP_OPERATIONS.has(operation.kind) ? { step: 'swap' } : { step: 'verify' };
}

function firstStepOf(tracking: StepTracking): StepPhase {
  if (tracking.flow === 'import') {
    return { step: tracking.operationId === null ? 'pick' : 'verify' };
  }
  return tracking.flow === 'market'
    ? { step: 'download', progress: undefined }
    : { step: 'verify' };
}

/** 这次操作此刻在哪一步。 */
function stepPhaseOf(
  tracking: StepTracking,
  market: { readonly list: PluginList | undefined; readonly cards: readonly ConfirmCard[] },
): StepPhase {
  const { operationId, confirmed } = tracking;
  if (tracking.isCanceled) {
    return { step: 'canceled' };
  }
  const { list } = market;
  if (operationId === null || list === undefined) {
    return firstStepOf(tracking);
  }
  const problem = failureOf(list, operationId);
  if (problem !== undefined) {
    return { step: 'failed', problem };
  }
  const card = market.cards.find((each) => each.operationId === operationId);
  if (card !== undefined && confirmed === null) {
    return { step: 'confirm', card };
  }
  const running = runningPhaseOf(list, operationId);
  if (running !== undefined) {
    return running;
  }
  if (confirmed === null) {
    return firstStepOf(tracking);
  }
  return isApplied(list, confirmed) ? { step: 'done' } : { step: 'swap' };
}

// 失败、取消时停在哪一步：确认过的停在换上，没确认的停在核对（导入、市场）或确认
function stoppedAt(tracking: StepTracking, steps: readonly StepName[]): number {
  const step = tracking.confirmed === null ? 'verify' : 'swap';
  const index = steps.indexOf(step);
  return index === -1 ? 0 : index;
}

/** 步骤卡：一排步骤和此刻这一步。 */
export function stepCardOf(
  tracking: StepTracking,
  market: { readonly list: PluginList | undefined; readonly cards: readonly ConfirmCard[] },
): StepCardView {
  const steps = FLOW_STEPS[tracking.flow];
  const phase = stepPhaseOf(tracking, market);
  const isStopped = phase.step === 'failed' || phase.step === 'canceled';
  // 退回、卸载没有「核对」那一步：host 还在准备确认卡时算在第一步（确认）上
  const reached = steps.findIndex((step) => step === phase.step);
  const currentIndex = isStopped ? stoppedAt(tracking, steps) : Math.max(0, reached);
  const canCancel =
    !isStopped &&
    tracking.operationId !== null &&
    CANCELABLE_STEPS.has(steps[currentIndex] ?? 'done');
  return { flow: tracking.flow, steps, phase, currentIndex, canCancel };
}

/** 确认时记下的「卡上要换的」：勾掉的不算；卸载的版本是 null（不在已安装里了）。 */
export function confirmedTargetsOf(
  card: ConfirmCard,
  unchecked: readonly string[],
): ConfirmedTarget[] {
  const skipped = new Set(unchecked);
  return card.items
    .filter((item) => !skipped.has(item.plugin.id))
    .map((item) => ({
      id: item.plugin.id,
      name: item.plugin.name,
      version: item.change === 'uninstall' ? null : item.plugin.version,
      isAsked: item.reason === 'asked',
    }));
}

/** 步骤条上一步怎么画：做完的打勾、正在的高亮、停下的红、没轮到的写数字。 */
type StepState = 'done' | 'current' | 'failed' | 'todo';

/**
 * 底下一排的主操作（定稿第 4.4.7 节：主操作在最右；这一步还点不了的灰着写「核对中…」，不藏）：
 * - `import`：选包那一步「导入」，路径空着灰着；
 * - `busy`：下载、核对、换上的时候灰着写在做什么（`busy:<步骤>`）；
 * - `confirm`：确认那一步，`label` 选字、`count` 是「更新（n 个）」的 n；
 * - `view-plugin`：生效以后「看「x」」（只点了一个插件时）；
 * - `pick-again`：导入没做成「换一个文件…」；`retry`：装、更新、退回没做成「重试」。
 */
export type StepPrimary =
  | { readonly kind: 'import'; readonly isEnabled: boolean }
  | { readonly kind: 'busy'; readonly labelKey: string; readonly isEnabled: false }
  | {
      readonly kind: 'confirm';
      readonly label: ConfirmStepView['label'];
      readonly count: number;
      readonly isEnabled: boolean;
    }
  | {
      readonly kind: 'view-plugin';
      readonly pluginId: string;
      readonly name: DisplayText;
      readonly isEnabled: true;
    }
  | { readonly kind: 'pick-again' | 'retry'; readonly isEnabled: true };

/** 步骤卡要画的全部：步骤条、这一步、确认那一步的各节、底下一排。 */
export interface StepView {
  readonly flow: StepFlow;
  readonly steps: readonly {
    readonly name: StepName;
    /** 按它取步骤的名字（`step:<它>`，换上那一步各流程叫法不同）。 */
    readonly labelKey: string;
    readonly state: StepState;
  }[];
  readonly phase: StepPhase;
  readonly confirm: ConfirmStepView | null;
  /** 「取消」：没有是不出；换上中出但灰着（不能取消）。 */
  readonly cancel: { readonly isEnabled: boolean } | null;
  readonly primary: StepPrimary | null;
  /** 没做成、取消了：左下写「什么都没变」。 */
  readonly isNothingChanged: boolean;
}

const SWAP_LABELS: Readonly<Record<StepFlow, string>> = {
  market: 'swap',
  import: 'swap-import',
  rollback: 'swap-rollback',
  restore: 'swap-rollback',
  uninstall: 'swap-rollback',
};

function labelKeyOf(flow: StepFlow, step: StepName): string {
  return step === 'swap' ? SWAP_LABELS[flow] : step;
}

function stepStateOf(view: StepCardView, index: number): StepState {
  const isStopped = view.phase.step === 'failed' || view.phase.step === 'canceled';
  if (index === view.currentIndex) {
    if (isStopped) {
      return 'failed';
    }
    return view.phase.step === 'done' ? 'done' : 'current';
  }
  const isDone = index < view.currentIndex || view.phase.step === 'done';
  return isDone ? 'done' : 'todo';
}

function viewPluginOf(tracking: StepTracking): StepPrimary | null {
  const asked = (tracking.confirmed ?? []).filter((target) => target.isAsked);
  const [only] = asked;
  if (asked.length !== 1 || only === undefined) {
    return null;
  }
  return { kind: 'view-plugin', pluginId: only.id, name: only.name, isEnabled: true };
}

// 没做成以后的出路：导入换一个文件，装、更新、退回记着发的是什么就能重试
function failedPrimaryOf(tracking: StepTracking): StepPrimary | null {
  if (tracking.flow === 'import') {
    return { kind: 'pick-again', isEnabled: true };
  }
  return tracking.retry === null ? null : { kind: 'retry', isEnabled: true };
}

function busyOf(flow: StepFlow, step: 'download' | 'verify' | 'swap'): StepPrimary {
  return { kind: 'busy', labelKey: labelKeyOf(flow, step), isEnabled: false };
}

function primaryOf(
  view: StepCardView,
  input: { readonly tracking: StepTracking; readonly path: string },
  confirm: ConfirmStepView | null,
): StepPrimary | null {
  const { phase } = view;
  const { tracking } = input;
  if (confirm !== null) {
    const { label, checkedCount: count, canConfirm: isEnabled } = confirm;
    return { kind: 'confirm', label, count, isEnabled };
  }
  if (phase.step === 'pick') {
    return { kind: 'import', isEnabled: input.path.trim() !== '' };
  }
  if (phase.step === 'download' || phase.step === 'verify' || phase.step === 'swap') {
    return busyOf(view.flow, phase.step);
  }
  if (phase.step === 'done') {
    return viewPluginOf(tracking);
  }
  return phase.step === 'failed' ? failedPrimaryOf(tracking) : null;
}

const SETTLED_STEPS: ReadonlySet<StepPhase['step']> = new Set(['done', 'failed', 'canceled']);

function cancelOf(view: StepCardView): StepView['cancel'] {
  if (SETTLED_STEPS.has(view.phase.step)) {
    return null;
  }
  return { isEnabled: view.canCancel || view.phase.step === 'pick' };
}

// 没做成、取消了才是「什么都没变」；没装全（partial-install）是装上了一部分，不能这么写
function isNothingChanged(phase: StepPhase): boolean {
  if (phase.step === 'canceled') {
    return true;
  }
  return phase.step === 'failed' && phase.problem.code !== PARTIAL_INSTALL;
}

/** 步骤卡此刻要画的：`unchecked` 是确认卡上勾掉的，`path` 是导入时路径框里的字。 */
export function stepViewOf(input: {
  readonly tracking: StepTracking;
  readonly market: {
    readonly list: PluginList | undefined;
    readonly cards: readonly ConfirmCard[];
  };
  readonly unchecked: readonly string[];
  readonly path: string;
}): StepView {
  const view = stepCardOf(input.tracking, input.market);
  const { phase, flow } = view;
  const confirm = phase.step === 'confirm' ? confirmStepOf(phase.card, input.unchecked) : null;
  return {
    flow,
    steps: view.steps.map((name, index) => ({
      name,
      labelKey: labelKeyOf(flow, name),
      state: stepStateOf(view, index),
    })),
    phase,
    confirm,
    cancel: cancelOf(view),
    primary: primaryOf(view, input, confirm),
    isNothingChanged: isNothingChanged(phase),
  };
}
