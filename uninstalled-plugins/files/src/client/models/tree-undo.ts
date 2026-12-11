// 撤销（需求 0083）：新建、改名、挪、拷各记一步，⌘Z 倒着做回去；新建的、拷出来的撤销是移到废纸篓（软件里没有找不回来的
// 删除）。移到废纸篓和替换过同名项的不能撤销（被移走的在废纸篓里）：记成一步「不能撤销」并丢掉更早的，按 ⌘Z 只说一声，
// 不越过它去撤更早的（那时盘上已经跟当初对不上，撤了容易撤错）
import type { PasteMode } from '@openatelier/sdk';
import type { PlacedItem } from './tree-transfer.ts';

/** 撤销时做的一件事：把一项移到废纸篓，或者挪回 `parent` 下叫 `name`。 */
export type UndoStep =
  | { readonly kind: 'trash'; readonly path: string }
  | {
      readonly kind: 'move';
      readonly path: string;
      readonly parent: string;
      readonly name: string;
    };

/** 能撤销的一步（倒着做里面的几件事），或者一步不能撤销的。 */
export type UndoEntry =
  | { readonly kind: 'steps'; readonly steps: readonly UndoStep[] }
  | { readonly kind: 'irreversible'; readonly reason: 'trash' | 'replace' };

// 只记最近这么多步
const UNDO_LIMIT = 50;

/** 记下一步；超过上限丢掉最早的。不能撤销的一步把更早的都丢掉。 */
export function withUndo(stack: readonly UndoEntry[], entry: UndoEntry): UndoEntry[] {
  if (entry.kind === 'irreversible') {
    return [entry];
  }
  return [...stack, entry].slice(-UNDO_LIMIT);
}

/** 一批拷、挪放好的项怎么撤：拷出来的移到废纸篓，挪过去的挪回原处；替换过同名项的不能撤销。什么都没放好时不记。 */
export function undoOfPlaced(placed: readonly PlacedItem[], mode: PasteMode): UndoEntry | null {
  if (placed.length === 0) {
    return null;
  }
  if (placed.some((each) => each.isReplacing)) {
    return { kind: 'irreversible', reason: 'replace' };
  }
  const steps = placed.map(({ from, path }): UndoStep =>
    mode === 'copy'
      ? { kind: 'trash', path }
      : { kind: 'move', path, parent: from.parent, name: from.name },
  );
  return { kind: 'steps', steps };
}
