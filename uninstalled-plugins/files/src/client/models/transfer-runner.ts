// 在后台接着做的拷、挪和撤销（需求 0083）。不在命令里等：拷一个大文件夹要好几秒，命令按顺序执行，等着会挡住打字、点行。
// 每做完一项把它放进它所在文件夹读到的东西里（不等监听报，好马上选中它），监听晚些报来的是同一项，换上也一样
import {
  pasteStepOf,
  RemoteError,
  type Context,
  type FsConflictPolicy,
  type FsEntry,
  type HostId,
} from '@openatelier/sdk';
import { withRemoval, withUpsert } from './listing-changes.ts';
import { failureOf } from './read-failure.ts';
import type { Listing } from './tree-rows.ts';
import { withFailure, withRows, type FileTreeState } from './tree-state.ts';
import type { TreeStore } from './tree-store.ts';
import type { TransferStep, TreeTransfer } from './tree-transfer.ts';
import { undoOfPlaced, withUndo, type UndoStep } from './tree-undo.ts';

type Listings = FileTreeState['listings'];

function isConflict(error: unknown): boolean {
  return error instanceof RemoteError && error.code === 'CONFLICT';
}

function namesIn(state: FileTreeState, directory: string): string[] {
  return (state.listings.get(directory)?.entries ?? []).map((entry) => entry.name);
}

// 还没读过的文件夹不管：展开时会读到
function changedListing(
  listings: Listings,
  directory: string,
  change: (listing: Listing) => Listing,
): Listings {
  const listing = listings.get(directory);
  if (listing === undefined) {
    return listings;
  }
  return new Map(listings).set(directory, change(listing));
}

/** 一项放好了：放进目标文件夹读到的东西里，挪的话从原来的文件夹里拿掉。 */
function withPlaced(
  state: FileTreeState,
  placed: { readonly step: TransferStep; readonly entry: FsEntry; readonly isMove: boolean },
): Listings {
  const { step, entry, isMove } = placed;
  const added = changedListing(state.listings, step.directory, (listing) =>
    withUpsert(listing, entry),
  );
  return isMove
    ? changedListing(added, step.item.parent, (listing) => withRemoval(listing, step.item.path))
    : added;
}

/** 正在做的那一批和做它要的：现在的状态、那一批、在哪台电脑上；卡关了、没有在做的时为 `null`。 */
function runningOf(store: TreeStore): {
  readonly state: FileTreeState;
  readonly transfer: TreeTransfer;
  readonly hostId: HostId;
} | null {
  const state = store.current();
  const transfer = state?.transfer ?? null;
  const hostId = state?.folder?.hostId;
  if (state === undefined || transfer === null || hostId === undefined) {
    return null;
  }
  return { state, transfer, hostId };
}

/** 选中做好的这几项、最后一项滚到眼前；一项都没有时不动选中。 */
function withSelected(state: FileTreeState, paths: readonly string[]): FileTreeState {
  const [first] = paths;
  const last = paths.at(-1);
  if (first === undefined || last === undefined) {
    return state;
  }
  const selection = { selected: new Set(paths), anchor: first, focus: last };
  return { ...state, selection, pendingReveal: last };
}

// 换上状态，再把搜索结果重新找一遍（结果是一次找出来的，不跟着盘上变）
function commitAndSearch(store: TreeStore, next: FileTreeState): void {
  store.commit(next);
  store.search(next);
}

/** 一批做完（或者停下）：选中放好的项，记一步撤销；剪切的贴完了清掉剪贴板；没做成写在顶上。 */
function finishTransfer(store: TreeStore, failure: unknown): void {
  const running = runningOf(store);
  if (running === null) {
    return;
  }
  const { state, transfer } = running;
  const undo = undoOfPlaced(transfer.placed, transfer.mode);
  const hasMovedClipboard =
    transfer.isFromClipboard && transfer.mode === 'move' && transfer.placed.length > 0;
  const finished = withSelected(
    {
      ...state,
      transfer: null,
      clipboard: hasMovedClipboard ? null : state.clipboard,
      undoStack: undo === null ? state.undoStack : withUndo(state.undoStack, undo),
    },
    transfer.placed.map((each) => each.path),
  );
  const action = transfer.mode === 'copy' ? 'copyItems' : 'moveItems';
  commitAndSearch(
    store,
    withRows(
      failure === null ? finished : withFailure(finished, { action, failure: failureOf(failure) }),
    ),
  );
}

/** 做一批里的下一项。回 `true` 是接着做下一项；`false` 是停下了（做完、重名等用户答、出错、卡关了）。 */
async function placeNext(
  ctx: Context,
  store: TreeStore,
  policy: FsConflictPolicy | undefined,
): Promise<boolean> {
  const running = runningOf(store);
  if (running === null) {
    return false;
  }
  const { state, transfer, hostId } = running;
  const step = transfer.steps[transfer.nextStep];
  if (step === undefined) {
    finishTransfer(store, null);
    return false;
  }
  const plan = pasteStepOf(step.item, {
    mode: transfer.mode,
    directory: step.directory,
    existingNames: namesIn(state, step.directory),
    copyWord: transfer.copyWord,
  });
  if (plan.kind === 'skip') {
    store.commit({ ...state, transfer: { ...transfer, nextStep: transfer.nextStep + 1 } });
    return true;
  }
  const onConflict = policy ?? plan.onConflict;
  const request = { hostId, source: step.item.path, parent: step.directory, name: plan.name };
  try {
    const entry = await ctx.fs.call(plan.kind, { ...request, onConflict });
    commitPlaced(store, { step, entry, isReplacing: onConflict === 'replace' });
    return true;
  } catch (error) {
    stopAt(store, { step, error });
    return false;
  }
}

function commitPlaced(
  store: TreeStore,
  placed: { readonly step: TransferStep; readonly entry: FsEntry; readonly isReplacing: boolean },
): void {
  const running = runningOf(store);
  if (running === null) {
    return;
  }
  const { state, transfer } = running;
  const { step, entry, isReplacing } = placed;
  const listings = withPlaced(state, { step, entry, isMove: transfer.mode === 'move' });
  const advanced: TreeTransfer = {
    ...transfer,
    nextStep: transfer.nextStep + 1,
    placed: [...transfer.placed, { from: step.item, path: entry.path, isReplacing }],
  };
  store.commit(withRows({ ...state, listings, transfer: advanced }));
}

// 重名停在这一项上等用户答；别的错到此为止，做好的照样选中、能撤销
function stopAt(
  store: TreeStore,
  stop: { readonly step: TransferStep; readonly error: unknown },
): void {
  const running = runningOf(store);
  if (running === null) {
    return;
  }
  const { state, transfer } = running;
  if (isConflict(stop.error)) {
    store.commit({ ...state, transfer: { ...transfer, conflict: stop.step.item.name } });
    return;
  }
  finishTransfer(store, stop.error);
}

/**
 * 接着做正在拷、挪的那一批，做到完或者停下。`policy` 是用户刚答的重名怎么办，只管停下的那一项。
 * 出错都在里面收好（写在顶上），不往外抛。
 */
export async function runTransfer(
  ctx: Context,
  store: TreeStore,
  policy?: FsConflictPolicy,
): Promise<void> {
  let answered = policy;
  while (await placeNext(ctx, store, answered)) {
    answered = undefined;
  }
}

/** 收尾一批：用户答了「停止」。 */
export function stopTransfer(store: TreeStore): void {
  finishTransfer(store, null);
}

async function undoOne(ctx: Context, hostId: HostId, step: UndoStep): Promise<FsEntry | null> {
  if (step.kind === 'trash') {
    await ctx.fs.call('trash', { hostId, path: step.path });
    return null;
  }
  return ctx.fs.call('move', { hostId, source: step.path, parent: step.parent, name: step.name });
}

/** 倒着做一步撤销里的几件事；挪回去的选中。哪一件没做成就停下，写在顶上。 */
export async function runUndo(
  ctx: Context,
  store: TreeStore,
  undo: { readonly hostId: HostId; readonly steps: readonly UndoStep[] },
): Promise<void> {
  const movedBack: string[] = [];
  let failure: unknown = null;
  try {
    for (const step of undo.steps.toReversed()) {
      const entry = await undoOne(ctx, undo.hostId, step);
      if (entry !== null) {
        movedBack.push(entry.path);
      }
    }
  } catch (error) {
    failure = error;
  }
  const state = store.current();
  if (state === undefined) {
    return;
  }
  const undone = withSelected(state, movedBack);
  commitAndSearch(
    store,
    withRows(
      failure === null
        ? undone
        : withFailure(undone, { action: 'undo', failure: failureOf(failure) }),
    ),
  );
}
