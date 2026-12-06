// 把 0028 的规则串起来：目录内容 → 排好、筛好、标好能不能点的行，以及按主按钮会交出去什么
import type { DisplayText, FsEntry, HostId, PickMode } from '@openatelier/sdk';
import { findNameHit, type NameHit } from './name-match.ts';
import {
  canClick,
  canPick,
  pickTarget,
  type PickBlocker,
  type PickCandidate,
  type PickRules,
} from './pick-target.ts';
import type { Selection } from './selection.ts';
import { createListingSorter, type ListingView, type SortKey } from './sort-entries.ts';

/**
 * 列表里的一行：这一项、能不能点中、调用方标的不能选的原因、跟过滤词命中的那一段。列表里就地展开出来的行带着缩进几层
 * （`depth`）和它在哪个展开的文件夹里（`container`）；当前目录这一层的不带。
 */
export interface PickerRow {
  readonly entry: FsEntry;
  readonly canClick: boolean;
  readonly disabledReason?: DisplayText;
  readonly hit?: NameHit;
  readonly depth?: number;
  readonly container?: string;
}

/** 主按钮为什么不可点；调用方标的原因原样是 `DisplayText`，由视图按当前语言显示。 */
type PickerBlocker =
  | Exclude<PickBlocker, { readonly kind: 'disabled' }>
  | { readonly kind: 'disabled'; readonly name: string; readonly reason: DisplayText };

/** 按主按钮会交出去什么、能不能按，见 0028 的 `pickTarget`。 */
export interface PickerTarget {
  readonly paths: readonly string[];
  readonly isCurrentDirectory: boolean;
  readonly blocker?: PickerBlocker;
}

/** 调用方定的、这次选择不变的规则：用法、筛哪些扩展名、哪些路径不能选。 */
export interface PickerRules {
  readonly mode: PickMode;
  readonly extensions: readonly string[];
  readonly disabled: readonly {
    readonly hostId: HostId;
    readonly path: string;
    readonly reason: DisplayText;
  }[];
}

/** 算行要用到的：哪台电脑、目录内容、看法、过滤词。 */
export interface RowsInput {
  readonly hostId: HostId;
  readonly entries: readonly FsEntry[];
  readonly view: ListingView;
  readonly query: string;
}

/** 算主按钮要用到的：选中了哪些、现在这个目录（还没定下来时是 `null`）以及它读不读得了。 */
export interface TargetInput {
  readonly hostId: HostId;
  readonly entries: readonly FsEntry[];
  readonly selection: Selection;
  readonly directory: { readonly path: string; readonly name: string } | null;
  readonly isDirectoryReadable: boolean;
}

const NOTHING_PICKED: PickerTarget = {
  paths: [],
  isCurrentDirectory: false,
  blocker: { kind: 'nothing-picked' },
};

/** 文件夹包括指向文件夹的链接；Mac 的应用包当文件。 */
export function isFolder(entry: FsEntry): boolean {
  return entry.kind === 'dir' || entry.linkTarget?.kind === 'dir';
}

// 种类名要按语言翻，模型拿不到语言：先按「文件夹在前、再按扩展名」排，换成翻好的种类名是界面那条线的事
function sortKeyOf(entry: FsEntry): SortKey {
  const dot = entry.name.lastIndexOf('.');
  const extension = dot > 0 ? entry.name.slice(dot + 1).toLowerCase() : '';
  const modifiedAt = entry.mtime === undefined ? undefined : Date.parse(entry.mtime);
  return {
    name: entry.name,
    isFolder: isFolder(entry),
    isHidden: entry.hidden,
    kindLabel: isFolder(entry) ? '' : extension,
    ...(modifiedAt === undefined ? {} : { modifiedAt }),
    ...(entry.size === undefined ? {} : { size: entry.size }),
  };
}

/** 判断能不能选时的一项。悬空的、成环的链接都点不开。 */
function candidateOf(entry: FsEntry): PickCandidate {
  const target = entry.linkTarget?.kind;
  return {
    path: entry.path,
    name: entry.name,
    isFolder: isFolder(entry),
    isReadable: entry.readable,
    isBrokenLink: entry.kind === 'symlink' && (target === 'missing' || target === 'loop'),
  };
}

/**
 * 这次选择专用的行计算器：同一份目录（同一个数组）、同样的看法只排一次、每一项只标一次能不能点，每次按键只按过滤词再筛一遍。
 */
export class PickerRowMaker {
  private readonly rules: PickerRules;
  private readonly sort = createListingSorter(sortKeyOf);
  private readonly rowsBySorted = new WeakMap<readonly FsEntry[], readonly PickerRow[]>();

  constructor(rules: PickerRules) {
    this.rules = rules;
  }

  /** 排好、按过滤词筛好的行。 */
  rowsOf(input: RowsInput): readonly PickerRow[] {
    const sorted = this.sort(input.entries, input.view);
    let rows = this.rowsBySorted.get(sorted);
    if (rows === undefined) {
      rows = this.markRows(sorted, input.hostId);
      this.rowsBySorted.set(sorted, rows);
    }
    if (input.query === '') {
      return rows;
    }
    return rows.flatMap((row) => {
      const hit = findNameHit(row.entry.name, input.query);
      return hit === undefined ? [] : [{ ...row, hit }];
    });
  }

  /** 按主按钮会交出去什么、能不能按。 */
  targetOf(input: TargetInput): PickerTarget {
    if (input.directory === null) {
      return NOTHING_PICKED;
    }
    const selected = input.entries
      .filter((entry) => input.selection.selected.has(entry.path))
      .map(candidateOf);
    const current: PickCandidate = {
      path: input.directory.path,
      name: input.directory.name,
      isFolder: true,
      isReadable: input.isDirectoryReadable,
      isBrokenLink: false,
    };
    const target = pickTarget(selected, current, this.pickRulesFor(input.hostId));
    if (target.blocker?.kind !== 'disabled') {
      return target;
    }
    const reason = this.rules.disabled[Number(target.blocker.reason)]?.reason;
    return { ...target, blocker: { ...target.blocker, reason: reason ?? target.blocker.reason } };
  }

  /** 能不能交出去，⇧ 连选只选得上这些；见 0028 的 `canPick`。 */
  isPickable(entry: FsEntry, hostId: HostId): boolean {
    return canPick(candidateOf(entry), this.pickRulesFor(hostId));
  }

  private markRows(sorted: readonly FsEntry[], hostId: HostId): readonly PickerRow[] {
    const pickRules = this.pickRulesFor(hostId);
    return sorted.map((entry) => {
      const row = { entry, canClick: canClick(candidateOf(entry), pickRules) };
      const index = this.disabledIndexOf(hostId, entry.path);
      const reason = this.rules.disabled[index]?.reason;
      return reason === undefined ? row : { ...row, disabledReason: reason };
    });
  }

  private disabledIndexOf(hostId: HostId, path: string): number {
    return this.rules.disabled.findIndex((each) => each.hostId === hostId && each.path === path);
  }

  // 0028 的规则里原因是字符串；调用方给的是 DisplayText，到视图里才按语言显示。交给规则的是 disabled 里的下标，出来再换回原因
  private pickRulesFor(hostId: HostId): PickRules {
    return {
      mode: this.rules.mode,
      extensions: this.rules.extensions,
      disabledReasonOf: (path) => {
        const index = this.disabledIndexOf(hostId, path);
        return index < 0 ? undefined : String(index);
      },
    };
  }
}
