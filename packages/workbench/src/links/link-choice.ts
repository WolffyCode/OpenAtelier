import {
  boundGroupsOf,
  factoryRuleOf,
  ruleOf,
  rulesForChoice,
  rulesForSameCard,
  type ContentTabState,
  type JumpRules,
} from '@openatelier/client-core';
import type { CardId, OpensDeclaration } from '@openatelier/sdk';

// 联动面板的「四选一」（需求 0128）：规则还是 0003 的三种目标加同组，这里只把它们换成用户看到的四个选项。
// 同组现在只在一个页签里；需求 0150 把它放大到整张画布后，这几个读法换成 client-core 给的

/** 页签上跟跳转有关的两样：自己改过的规则、固定住的目标卡。 */
type JumpHolder = Pick<ContentTabState, 'jump' | 'bound'>;

/** 画布上用得着的那几种场景，按 `opens` 声明的顺序：设置窗口里专用的 `next` 不算。 */
export function canvasKindsOf(opens: OpensDeclaration): string[] {
  return Object.keys(opens).filter((kind) => factoryRuleOf(opens, kind) !== undefined);
}

/** 一种场景在面板里选的是哪一项：同组里不止它一个就是「新增后跟别的一起固定」。 */
export type LinkChoice = 'new' | 'bound' | 'together' | 'existing';

/** 这个页签对这种场景现在选的是哪一项；没声明过的场景是 `undefined`。 */
export function choiceOf(
  tab: JumpHolder,
  opens: OpensDeclaration,
  kind: string,
): LinkChoice | undefined {
  const rule = ruleOf(tab, opens, kind);
  if (rule?.target !== 'bound') {
    return rule?.target;
  }
  const members = boundGroupsOf(tab, opens).get(rule.group) ?? [];
  return members.length > 1 ? 'together' : 'bound';
}

/** 同组里除了它还有谁，按 `opens` 声明的顺序。 */
export function matesOf(tab: JumpHolder, opens: OpensDeclaration, kind: string): string[] {
  const rule = ruleOf(tab, opens, kind);
  if (rule?.target !== 'bound') {
    return [];
  }
  return (boundGroupsOf(tab, opens).get(rule.group) ?? []).filter((each) => each !== kind);
}

/** 多选清单里一个没勾的功能现在是什么：每次新增、开进选好的卡、在别的组里（跟谁一起）；就是普通的新增后固定时没有说明。 */
export type MateNote =
  { readonly kind: 'new' | 'existing' } | { readonly kind: 'elsewhere'; readonly with: string };

/** 多选清单里 `mate` 那一行：勾没勾上、没勾时旁边写什么。 */
export function mateStateOf(
  tab: JumpHolder,
  opens: OpensDeclaration,
  pair: { readonly kind: string; readonly mate: string },
): { readonly isChecked: boolean; readonly note: MateNote | undefined } {
  const isChecked = matesOf(tab, opens, pair.kind).includes(pair.mate);
  if (isChecked) {
    return { isChecked, note: undefined };
  }
  const mateChoice = choiceOf(tab, opens, pair.mate);
  if (mateChoice === 'new' || mateChoice === 'existing') {
    return { isChecked, note: { kind: mateChoice } };
  }
  const [other] = matesOf(tab, opens, pair.mate);
  return { isChecked, note: other === undefined ? undefined : { kind: 'elsewhere', with: other } };
}

function asBound(holder: JumpHolder, opens: OpensDeclaration, kind: string): JumpHolder {
  if (ruleOf(holder, opens, kind)?.target === 'bound') {
    return holder;
  }
  return { ...holder, jump: rulesForChoice(holder, opens, { kind, target: 'bound' }) };
}

/**
 * 在 `kind` 的多选清单里勾上或去掉 `mate`，算出这个页签自己改的那一套。0003 的「同一张」要两种都是新增后固定，
 * 勾上一个「每次新增」「选择已有」的，先把它（和还不是新增后固定的 `kind`）改成新增后固定，再并组。
 * @throws 两种场景没在 `opens` 里声明过时
 */
export function rulesForMate(
  tab: JumpHolder,
  opens: OpensDeclaration,
  toggle: {
    readonly kind: string;
    readonly mate: string;
    readonly liveCardIds: ReadonlySet<CardId>;
  },
): JumpRules {
  const holder = asBound(asBound(tab, opens, toggle.kind), opens, toggle.mate);
  return rulesForSameCard(holder, opens, toggle);
}

/**
 * 选「新增后固定」：它在一组里时退出来单独一组（等于在同组别的那一行去掉它的勾），否则照 0003 改成新增后固定。
 * @throws 这种场景没在 `opens` 里声明过时
 */
export function rulesForAlone(
  tab: JumpHolder,
  opens: OpensDeclaration,
  pick: { readonly kind: string; readonly liveCardIds: ReadonlySet<CardId> },
): JumpRules {
  const [mate] = matesOf(tab, opens, pick.kind);
  if (mate === undefined) {
    return rulesForChoice(tab, opens, { kind: pick.kind, target: 'bound' });
  }
  return rulesForSameCard(tab, opens, {
    kind: mate,
    mate: pick.kind,
    liveCardIds: pick.liveCardIds,
  });
}
