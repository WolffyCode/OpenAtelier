import {
  factoryRuleOf,
  type ContentTabState,
  type JumpFeature,
  type JumpFeatureState,
  type JumpRule,
} from '@openatelier/client-core';
import type { OpensDeclaration } from '@openatelier/sdk';

// 联动面板的「四选一」（需求 0128）：规则还是 0003 的三种目标，同组放大到整张画布（需求 0150），
// 这里只把 client-core 给的功能状态换成用户看到的四个选项

/** 这个页签在画布上用得着的那几种场景，按 `opens` 声明的顺序：设置窗口里专用的 `next` 不算。 */
export function canvasKindsOf(tab: Pick<ContentTabState, 'id'>, opens: OpensDeclaration): string[] {
  return Object.keys(opens).filter((kind) => factoryRuleOf(tab, opens, kind) !== undefined);
}

/** 一种功能在面板里选的是哪一项：同组里不止它一个就是「新增后跟别的一起固定」。 */
export type LinkChoice = 'new' | 'bound' | 'together' | 'existing';

/** 两个是不是同一个功能（同一个页签的同一种场景）。 */
export function isSameFeature(first: JumpFeature | null, second: JumpFeature): boolean {
  return first?.tabId === second.tabId && first.kind === second.kind;
}

function choiceOfRule(rule: JumpRule, hasMates: boolean): LinkChoice {
  if (rule.target !== 'bound') {
    return rule.target;
  }
  return hasMates ? 'together' : 'bound';
}

/** 这个功能现在选的是哪一项。 */
export function choiceOf(feature: JumpFeatureState): LinkChoice {
  return choiceOfRule(feature.rule, feature.mates.length > 0);
}

/** 出厂默认是哪一项：同一个页签里声明了同一组的不止它一个，出厂就是「新增后跟别的一起固定」。 */
export function factoryChoiceOf(
  feature: JumpFeatureState,
  features: readonly JumpFeatureState[],
): LinkChoice {
  const { factory } = feature;
  const hasFactoryMates =
    factory.target === 'bound' &&
    features.some(
      (other) =>
        other !== feature &&
        other.factory.target === 'bound' &&
        other.factory.group === factory.group,
    );
  return choiceOfRule(factory, hasFactoryMates);
}

/** 多选清单里能跟它一起固定的：画布上别的功能，这张卡的在前，其余按画布上的顺序。 */
export function mateCandidatesOf(
  feature: JumpFeatureState,
  features: readonly JumpFeatureState[],
): JumpFeatureState[] {
  const others = features.filter((each) => !isSameFeature(each, feature));
  const onThisCard = others.filter((each) => each.cardId === feature.cardId);
  const elsewhere = others.filter((each) => each.cardId !== feature.cardId);
  return [...onThisCard, ...elsewhere];
}

/** 多选清单里一个没勾的功能现在是什么：每次新增、开进选好的卡、在别的组里（跟谁一起）；就是普通的新增后固定时没有说明。 */
export type MateNote =
  | { readonly kind: 'new' | 'existing' }
  | { readonly kind: 'elsewhere'; readonly with: JumpFeature };

/** 在 `feature` 的多选清单里，`mate` 那一行勾没勾上、没勾时旁边写什么。 */
export function mateStateOf(
  feature: JumpFeatureState,
  mate: JumpFeatureState,
): { readonly isChecked: boolean; readonly note: MateNote | undefined } {
  const isChecked = feature.mates.some((each) => isSameFeature(each, mate));
  if (isChecked) {
    return { isChecked, note: undefined };
  }
  const mateChoice = choiceOf(mate);
  if (mateChoice === 'new' || mateChoice === 'existing') {
    return { isChecked, note: { kind: mateChoice } };
  }
  const [other] = mate.mates;
  return { isChecked, note: other === undefined ? undefined : { kind: 'elsewhere', with: other } };
}
