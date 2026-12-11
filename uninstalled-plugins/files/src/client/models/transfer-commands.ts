// 拷贝、剪切、粘贴、拖动、撤销的命令（需求 0083）。命令只定下要做什么、换上状态，真正拷、挪、撤销在后台接着做
// （transfer-runner），命令马上返回
import type { Context } from '@openatelier/sdk';
import type { TreeCommands } from './tree-commands.ts';
import { selectedEntryPaths, withExpanded, type FileTreeState } from './tree-state.ts';
import type { TreeStore } from './tree-store.ts';
import { canDropInto, folderTargetOf, itemsOf } from './tree-targets.ts';
import { transferOf, type TreeTransfer } from './tree-transfer.ts';
import { runTransfer, runUndo, stopTransfer } from './transfer-runner.ts';

type TransferCommandName =
  'copySelected' | 'cutSelected' | 'clearCut' | 'paste' | 'dropItems' | 'resolveConflict' | 'undo';

const NOT_FOUND = -1;

// 一批在做、搜着时不再开新的一批（搜着时放好的项不在结果里，看不见放到哪了）
function canStartTransfer(state: FileTreeState): boolean {
  return state.folder !== null && state.transfer === null && state.search === null;
}

// 放进的文件夹先展开，放好的项看得见
function withTargetOpen(state: FileTreeState, directory: string): FileTreeState {
  return directory === state.folder?.path
    ? state
    : withExpanded(state, { path: directory, isExpanded: true });
}

/** 把选中的项记进剪贴板的命令：拷贝或者剪切。 */
function remembering(mode: 'copy' | 'cut'): TreeCommands['copySelected'] {
  return (_input, { getState, setState }) => {
    const state = getState();
    const items = itemsOf(state, selectedEntryPaths(state));
    if (items.length > 0) {
      setState({ ...state, clipboard: { mode, items } });
    }
    return {};
  };
}

/** 开一批拷、挪：放进的文件夹先展开，换上这一批，在后台接着做。 */
function startTransfer(
  ctx: Context,
  store: TreeStore,
  batch: {
    readonly state: FileTreeState;
    readonly transfer: TreeTransfer;
    readonly directory: string;
  },
): void {
  const { state, transfer, directory } = batch;
  store.commit({ ...withTargetOpen(state, directory), transfer, notice: null });
  void runTransfer(ctx, store);
}

function clipboardCommands(): Pick<TreeCommands, 'copySelected' | 'cutSelected' | 'clearCut'> {
  return {
    copySelected: remembering('copy'),
    cutSelected: remembering('cut'),
    clearCut: (_input, { getState, setState }) => {
      const state = getState();
      if (state.clipboard?.mode === 'cut') {
        setState({ ...state, clipboard: null });
      }
      return {};
    },
  };
}

function placeCommands(
  ctx: Context,
  store: TreeStore,
): Pick<TreeCommands, 'paste' | 'dropItems' | 'resolveConflict'> {
  return {
    paste: ({ shouldMove, copyWord, near }, { getState }) => {
      const state = getState();
      const { clipboard, folder } = state;
      if (folder === null || clipboard === null || !canStartTransfer(state)) {
        return {};
      }
      const directory = folderTargetOf(state, near, folder.path);
      const mode = shouldMove || clipboard.mode === 'cut' ? 'move' : 'copy';
      const transfer = transferOf(clipboard.items, {
        mode,
        directory,
        isFromClipboard: true,
        copyWord,
      });
      startTransfer(ctx, store, { state, transfer, directory });
      return {};
    },
    dropItems: ({ paths, target, isCopy, copyWord }, { getState }) => {
      const state = getState();
      const items = itemsOf(state, paths);
      const targetIndex =
        target === state.folder?.path
          ? NOT_FOUND
          : state.rows.findIndex((row) => row.key === target);
      const isTargetShown = target === state.folder?.path || targetIndex !== NOT_FOUND;
      const canDrop = isTargetShown && canDropInto(state, { items, isCopy }, targetIndex);
      if (!canStartTransfer(state) || !canDrop) {
        return {};
      }
      const mode = isCopy ? 'copy' : 'move';
      const transfer = transferOf(items, {
        mode,
        directory: target,
        isFromClipboard: false,
        copyWord,
      });
      startTransfer(ctx, store, { state, transfer, directory: target });
      return {};
    },
    resolveConflict: ({ choice }, { getState }) => {
      const { transfer } = getState();
      if (transfer === null || transfer.conflict === null) {
        return {};
      }
      if (choice === 'stop') {
        stopTransfer(store);
        return {};
      }
      store.commit({ ...getState(), transfer: { ...transfer, conflict: null } });
      void runTransfer(ctx, store, choice);
      return {};
    },
  };
}

function undoCommands(ctx: Context, store: TreeStore): Pick<TreeCommands, 'undo'> {
  return {
    undo: (_input, { getState, setState }) => {
      const state = getState();
      const entry = state.undoStack.at(-1);
      const hostId = state.folder?.hostId;
      if (entry === undefined || hostId === undefined || state.transfer !== null) {
        return {};
      }
      if (entry.kind === 'irreversible') {
        setState({ ...state, notice: { kind: 'irreversible', reason: entry.reason } });
        return {};
      }
      setState({ ...state, undoStack: state.undoStack.slice(0, -1), notice: null });
      void runUndo(ctx, store, { hostId, steps: entry.steps });
      return {};
    },
  };
}

/** 拷贝、剪切、粘贴、拖动、撤销的命令。 */
export function transferCommands(
  ctx: Context,
  store: TreeStore,
): Pick<TreeCommands, TransferCommandName> {
  return { ...clipboardCommands(), ...placeCommands(ctx, store), ...undoCommands(ctx, store) };
}
