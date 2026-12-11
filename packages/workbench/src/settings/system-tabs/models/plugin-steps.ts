import type { ConfirmCard, PluginDiagnosticInfo, PluginList } from '@openatelier/protocol';

/*
 * 装、更新、导入、退回、卸载的一次操作走到哪一步（需求 0257，设置定稿第 4.4.7 节「一张居中的步骤卡」）。按操作 id 从插件
 * 列表的 `operation`、确认卡、带这个操作 id 的提示（0257 出入第 3 条）、列表里插件的版本算出来。纯函数。
 */

/** 哪一种操作：市场装和更新「下载 · 核对 · 确认 · 装上 · 生效」，导入「选包 · 核对 · 确认 · 导入 · 生效」，退回、卸载「确认 · 换上 · 生效」。 */
export type StepFlow = 'market' | 'import' | 'rollback' | 'uninstall';

/** 步骤卡上的一步。 */
export type StepName = 'pick' | 'download' | 'verify' | 'confirm' | 'swap' | 'done';

const FLOW_STEPS: Readonly<Record<StepFlow, readonly StepName[]>> = {
  market: ['download', 'verify', 'confirm', 'swap', 'done'],
  import: ['pick', 'verify', 'confirm', 'swap', 'done'],
  rollback: ['confirm', 'swap', 'done'],
  uninstall: ['confirm', 'swap', 'done'],
};

/** 这张步骤卡跟着的那次操作：页签点了以后记下的。 */
export interface StepTracking {
  readonly flow: StepFlow;
  /** 还没回操作 id（刚点、或导入还没点「导入」）是 null。 */
  readonly operationId: string | null;
  /** 点了确认：那时卡上要换的插件和版本（勾掉的不算），「生效」按它核。 */
  readonly confirmed: readonly { readonly id: string; readonly version: string | null }[] | null;
  readonly isCanceled: boolean;
}

/** 走到了哪一步、那一步的东西。 */
export type StepPhase =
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

const FAILED_CODES: ReadonlySet<string> = new Set([
  'operation-failed',
  'import-rejected',
  'partial-install',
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
function isApplied(
  list: PluginList,
  confirmed: readonly { readonly id: string; readonly version: string | null }[],
): boolean {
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
  const currentIndex = isStopped ? stoppedAt(tracking, steps) : steps.indexOf(phase.step);
  const canCancel =
    !isStopped &&
    tracking.operationId !== null &&
    CANCELABLE_STEPS.has(steps[currentIndex] ?? 'done');
  return { flow: tracking.flow, steps, phase, currentIndex: Math.max(0, currentIndex), canCancel };
}

/** 确认时记下的「卡上要换的」：勾掉的不算；卸载的版本是 null（不在已安装里了）。 */
export function confirmedTargetsOf(
  card: ConfirmCard,
  unchecked: readonly string[],
): { readonly id: string; readonly version: string | null }[] {
  const skipped = new Set(unchecked);
  return card.items
    .filter((item) => !skipped.has(item.plugin.id))
    .map((item) => ({
      id: item.plugin.id,
      version: item.change === 'uninstall' ? null : item.plugin.version,
    }));
}
