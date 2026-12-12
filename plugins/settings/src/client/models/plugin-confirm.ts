import type {
  AppChange,
  CapabilityLine,
  ConfirmCard,
  DisplayText,
  PluginDiagnosticInfo,
} from '@openatelier/sdk';

/*
 * 步骤卡「确认」那一步要画的（需求 0257，设置定稿第 4.4.7 节）：各节照定稿的顺序——这个包 → 一起改过的 → 影响 → 改了什么 →
 * 能力 → 要求，版本过低的最上面问「是否强制覆盖？」。都按 host 给的确认卡算好，视图只照着画。纯函数。
 */

type CardItem = ConfirmCard['items'][number];

/** 确认卡上的一个包：名字、怎么变（装 / 更新 / 导入 / 退回 / 卸载）、为什么在卡上、本地导入的比较结果。 */
interface ConfirmPackage {
  readonly id: string;
  readonly name: DisplayText;
  /** 按它选「安装 x」「a → b」这类话（`change:<它>`）。 */
  readonly change: string;
  readonly version: string;
  /** 更新的「从哪一版」；新装的没有。 */
  readonly current: string | undefined;
  /** `asked` 你点的、`required` 要一起装、`changedTogether` 一起改过的。 */
  readonly reason: string;
  /** 本地导入跟已有的比出来的（`comparison:<它>`）；不是导入的没有。 */
  readonly comparison: string | undefined;
  /** 本地导入的包在主机上的路径。 */
  readonly importedPath: string | undefined;
  /** 第一次导入个人插件：提醒「这不是官方插件，只装你信得过的」（K10 定，0256 出入第 7 条）。 */
  readonly isFirstImport: boolean;
  /** 一起改过的能勾掉，别的不能。 */
  readonly isCheckable: boolean;
  readonly isChecked: boolean;
}

/** 「能力」那一节里一个包：信任说明，和要确认的能力（更新的只列新增的，没变的收成一行）。 */
interface ConfirmCapabilities {
  readonly id: string;
  readonly name: DisplayText;
  readonly trust: readonly string[];
  readonly lines: readonly (CapabilityLine & { readonly isNew: boolean })[];
  /** 更新、导入的能力跟在用的一样：收成一行「能力跟在用的一样」。 */
  readonly isAllSame: boolean;
}

/**
 * 主按钮写什么：版本过低「强制覆盖」，导入「导入」，退回「回到上一个版本」，更新「更新（n 个）」，重新装一次（需求 0260），
 * 装回软件自带的「装回」（需求 0268），别的「安装」。
 */
type ConfirmLabel =
  'downgrade' | 'import' | 'rollback' | 'update' | 'reinstall' | 'restore' | 'install';

/** 「确认」那一步。 */
export interface ConfirmStepView {
  /** 本地导入的版本比在用的旧：最上面黄条「是否强制覆盖？」。 */
  readonly isDowngrade: boolean;
  /** 这个包：你点的、要一起装的。 */
  readonly packages: readonly ConfirmPackage[];
  /** 一起改过的：带勾，默认勾上。 */
  readonly together: readonly ConfirmPackage[];
  readonly impact: {
    /** 会回到默认的（「会回到默认：x、y」）；没有是空的。 */
    readonly resets: readonly string[];
    /** 有包写了 `interrupts`：「正在跑的对话会被打断」。 */
    readonly isInterrupting: boolean;
    /** 换上以后会用不了的插件。 */
    readonly breaks: readonly DisplayText[];
    /** 勾着的里有界面系统插件（需求 0269）：「确认后会重新载入界面」，做完这个窗口自己重载一次。 */
    readonly shouldReloadUi: boolean;
  };
  /** 改了什么：每个写了变更记录的包一组。 */
  readonly changes: readonly {
    readonly id: string;
    readonly name: DisplayText;
    readonly changes: readonly AppChange[];
  }[];
  readonly capabilities: readonly ConfirmCapabilities[];
  /** 要求：装不上的原因，按插件分；有就灰掉确认。 */
  readonly problems: readonly {
    readonly id: string;
    readonly name: DisplayText | string;
    readonly problem: PluginDiagnosticInfo;
  }[];
  readonly label: ConfirmLabel;
  /** 「更新（n 个）」的 n：没勾掉的个数。 */
  readonly checkedCount: number;
  readonly canConfirm: boolean;
}

const UPDATE_LIKE: ReadonlySet<string> = new Set([
  'update',
  'reinstall',
  'import',
  'restore-bundled',
]);
// 装回软件自带的（需求 0268，业务机制第 6.3 节）：比现在用的旧也是「装回」，卡上写明了，不另问强制覆盖
const LABEL_OF_CHANGE: Readonly<Record<string, ConfirmLabel>> = {
  import: 'import',
  rollback: 'rollback',
  update: 'update',
  reinstall: 'reinstall',
  'restore-bundled': 'restore',
};

function packageOf(item: CardItem, unchecked: readonly string[]): ConfirmPackage {
  const comparison = item.imported?.comparison;
  return {
    id: item.plugin.id,
    name: item.plugin.name,
    change: item.change,
    version: item.plugin.version,
    current: item.current,
    reason: item.reason,
    comparison,
    importedPath: item.imported?.path,
    isFirstImport: comparison === 'new' && item.plugin.kind === 'personal',
    isCheckable: item.reason === 'changedTogether',
    isChecked: !unchecked.includes(item.plugin.id),
  };
}

// 新装的列全；更新、导入的只列新增的，没新增的收成一行（定稿第 4.4.7 节）
function capabilitiesOf(item: CardItem): ConfirmCapabilities {
  const isUpdate = UPDATE_LIKE.has(item.change);
  const lines = isUpdate ? item.capabilities.filter((line) => line.isNew) : item.capabilities;
  return {
    id: item.plugin.id,
    name: item.plugin.name,
    trust: item.trust,
    lines,
    isAllSame: isUpdate && item.current !== undefined && lines.length === 0,
  };
}

function labelOf(card: ConfirmCard, isDowngrade: boolean): ConfirmLabel {
  if (isDowngrade) {
    return 'downgrade';
  }
  const change = card.items[0]?.change ?? 'install';
  return Object.hasOwn(LABEL_OF_CHANGE, change)
    ? (LABEL_OF_CHANGE[change] ?? 'install')
    : 'install';
}

/** 确认那一步：照定稿的顺序把确认卡拆成各节，算主按钮和能不能点。`unchecked` 是勾掉的插件 id。 */
export function confirmStepOf(card: ConfirmCard, unchecked: readonly string[]): ConfirmStepView {
  const isDowngrade = card.items.some((item) => item.imported?.comparison === 'downgrade');
  const all = card.items.map((item) => packageOf(item, unchecked));
  const nameOf = (id: string): DisplayText | string =>
    card.items.find((item) => item.plugin.id === id)?.plugin.name ?? id;
  const checkedCount = all.filter((each) => each.isChecked).length;
  return {
    isDowngrade,
    packages: all.filter((each) => !each.isCheckable),
    together: all.filter((each) => each.isCheckable),
    impact: {
      resets: card.items.flatMap((item) => item.resets.map((reset) => reset.what)),
      isInterrupting: card.items.some((item) => item.interrupts !== undefined),
      breaks: card.breaks.map((each) => each.name),
      shouldReloadUi: card.items.some(
        (item) => item.plugin.role !== undefined && !unchecked.includes(item.plugin.id),
      ),
    },
    changes: card.items
      .filter((item) => item.changes.length > 0)
      .map((item) => ({ id: item.plugin.id, name: item.plugin.name, changes: item.changes })),
    capabilities: card.items.map(capabilitiesOf),
    problems: card.problems.map(({ id, problem }) => ({ id, name: nameOf(id), problem })),
    label: labelOf(card, isDowngrade),
    checkedCount,
    canConfirm: card.problems.length === 0 && checkedCount > 0,
  };
}
