import type { CardId, OpenDefault, OpensDeclaration } from '@openatelier/sdk';
import { createGroupId } from '../ids.ts';
import type { ContentTabState, JumpRule } from '../models/canvas-state.ts';

// 页签跳转规则的纯逻辑（需求 0003）：取规则、只存跟出厂默认不一样的、联动设置里的单选和「同一张」多选

/** 页签上跟跳转有关的两样：自己改过的规则、固定住的目标卡。 */
export type JumpHolder = Pick<ContentTabState, 'jump' | 'bound'>;

/** 一个页签自己改过的那套规则：场景 → 规则。 */
export type JumpRules = Readonly<Record<string, JumpRule>>;

/** 联动设置里给一种场景选的目标：每次新增、新增后固定、选择已有（指定的卡）。 */
export type TargetChoice =
  | { readonly kind: string; readonly target: 'new' | 'bound' }
  | { readonly kind: string; readonly target: 'existing'; readonly cardId: CardId };

/** 「同一张」多选里，在 `kind` 那一行勾上或去掉 `mate`。 */
export interface SameCardToggle {
  readonly kind: string;
  readonly mate: string;
  /** 画布上还在的卡：判断哪一组已经有固定住的卡。 */
  readonly liveCardIds: ReadonlySet<CardId>;
}

// 规则表是普通对象，场景 id 来自插件：只认自己的键，不读到原型上的东西
function ownValue<Value>(
  record: Readonly<Record<string, Value>> | undefined,
  key: string,
): Value | undefined {
  return record !== undefined && Object.hasOwn(record, key) ? record[key] : undefined;
}

/** 组件给这种场景声明的出厂默认跳转，画布上用的、设置里用的都在内；没声明过时返回 `undefined`。 */
export function declaredOpenOf(opens: OpensDeclaration, kind: string): OpenDefault | undefined {
  return ownValue(opens, kind);
}

/**
 * 出厂默认换成画布上的规则：「新增后固定」没写组的，组 id 就是场景 id。没声明过这种场景、声明的是设置里用的跳转时
 * 返回 `undefined`。
 */
export function factoryRuleOf(opens: OpensDeclaration, kind: string): JumpRule | undefined {
  const declared = declaredOpenOf(opens, kind);
  if (declared === undefined || declared.target === 'next') {
    return undefined;
  }
  if (declared.target === 'new') {
    return { target: 'new' };
  }
  return { target: 'bound', group: declared.group ?? kind };
}

/** 页签自己给这种场景改过的规则；没改过（用出厂默认）时返回 `undefined`。 */
export function ownRuleOf(tab: JumpHolder, kind: string): JumpRule | undefined {
  return ownValue(tab.jump, kind);
}

/** 页签这一组固定住的卡；还没固定过时返回 `undefined`。卡可能已经被关掉了，用之前要查它还在不在。 */
export function boundCardIdOf(tab: JumpHolder, group: string): CardId | undefined {
  return ownValue(tab.bound, group);
}

/** 页签对这种场景现在用的规则：自己改过的 → 出厂默认。 */
export function ruleOf(
  tab: JumpHolder,
  opens: OpensDeclaration,
  kind: string,
): JumpRule | undefined {
  return ownRuleOf(tab, kind) ?? factoryRuleOf(opens, kind);
}

function isSameRule(first: JumpRule, second: JumpRule): boolean {
  if (first.target === 'bound') {
    const isSameGroup = second.target === 'bound' && second.group === first.group;
    return isSameGroup && second.autoChanged === first.autoChanged;
  }
  if (first.target === 'existing') {
    return second.target === 'existing' && second.cardId === first.cardId;
  }
  return second.target === 'new';
}

/** 换掉几种场景的规则，算出页签自己改的那一套：跟出厂默认一样的不存。 */
export function rulesWith(tab: JumpHolder, opens: OpensDeclaration, changes: JumpRules): JumpRules {
  const merged: JumpRules = { ...tab.jump, ...changes };
  return Object.fromEntries(
    Object.entries(merged).filter(([kind, rule]) => {
      const factory = factoryRuleOf(opens, kind);
      return factory === undefined || !isSameRule(rule, factory);
    }),
  );
}

/** 页签上「新增后固定」的各组：组 id → 组里的场景，都按 `opens` 声明的顺序。 */
export function boundGroupsOf(tab: JumpHolder, opens: OpensDeclaration): Map<string, string[]> {
  const groups = new Map<string, string[]>();
  for (const kind of Object.keys(opens)) {
    const rule = ruleOf(tab, opens, kind);
    if (rule?.target === 'bound') {
      groups.set(rule.group, [...(groups.get(rule.group) ?? []), kind]);
    }
  }
  return groups;
}

/** 这种场景现在指向哪张卡：「新增后固定」固定住的、「选择已有」指定的；每次新增、还没固定过的没有。 */
export function targetCardOf(
  tab: JumpHolder,
  opens: OpensDeclaration,
  kind: string,
): CardId | undefined {
  const rule = ruleOf(tab, opens, kind);
  if (rule?.target === 'bound') {
    return boundCardIdOf(tab, rule.group);
  }
  return rule?.target === 'existing' ? rule.cardId : undefined;
}

/** 线和组的颜色：按 `opens` 声明的顺序，第几种取调色板的第几色；同组的取组里第一种的。 */
export function colorSlotOf(tab: JumpHolder, opens: OpensDeclaration, kind: string): number {
  const rule = ruleOf(tab, opens, kind);
  const members = rule?.target === 'bound' ? boundGroupsOf(tab, opens).get(rule.group) : undefined;
  const leader = members?.[0] ?? kind;
  return Object.keys(opens).indexOf(leader);
}

function assertDeclared(opens: OpensDeclaration, kinds: readonly string[]): void {
  const undeclared = kinds.find((kind) => factoryRuleOf(opens, kind) === undefined);
  if (undeclared !== undefined) {
    throw new Error(`这个页签的组件没声明会打开 ${undeclared}`);
  }
}

// 单独一组：出厂那一组现在没人用就回出厂那组（「改过」跟着消失），否则新起一组
function soloGroupOf(tab: JumpHolder, opens: OpensDeclaration, kind: string): string {
  const factory = factoryRuleOf(opens, kind);
  if (factory?.target !== 'bound' || boundGroupsOf(tab, opens).has(factory.group)) {
    return createGroupId();
  }
  return factory.group;
}

/**
 * 联动设置里给一种场景选了目标，算出页签自己改的那一套。改成「新增后固定」时单独一组；
 * 选的就是现在的目标时组不变，只去掉「自动改的」标记。
 * @throws 这种场景没在 `opens` 里声明过时
 */
export function rulesForChoice(
  tab: JumpHolder,
  opens: OpensDeclaration,
  choice: TargetChoice,
): JumpRules {
  assertDeclared(opens, [choice.kind]);
  const current = ruleOf(tab, opens, choice.kind);
  if (choice.target === 'existing') {
    return rulesWith(tab, opens, {
      [choice.kind]: { target: 'existing', cardId: choice.cardId },
    });
  }
  if (choice.target === 'new') {
    return rulesWith(tab, opens, { [choice.kind]: { target: 'new' } });
  }
  const group = current?.target === 'bound' ? current.group : soloGroupOf(tab, opens, choice.kind);
  return rulesWith(tab, opens, { [choice.kind]: { target: 'bound', group } });
}

function hasLiveBoundCard(
  tab: JumpHolder,
  group: string,
  liveCardIds: ReadonlySet<CardId>,
): boolean {
  const cardId = boundCardIdOf(tab, group);
  return cardId !== undefined && liveCardIds.has(cardId);
}

// 勾上：mate 并进 kind 的组；mate 那组只有它自己、有固定住的卡，而 kind 的组还没有，就整组改用 mate 的组
function rulesForJoining(
  tab: JumpHolder,
  opens: OpensDeclaration,
  join: SameCardToggle & { readonly group: string; readonly mateGroup: string },
): JumpRules {
  const groups = boundGroupsOf(tab, opens);
  const isMateAlone = groups.get(join.mateGroup)?.length === 1;
  const shouldKeepMateCard =
    isMateAlone &&
    !hasLiveBoundCard(tab, join.group, join.liveCardIds) &&
    hasLiveBoundCard(tab, join.mateGroup, join.liveCardIds);
  const movers = shouldKeepMateCard ? (groups.get(join.group) ?? []) : [join.mate];
  const group = shouldKeepMateCard ? join.mateGroup : join.group;
  const changes = Object.fromEntries(
    movers.map((member): [string, JumpRule] => [member, { target: 'bound', group }]),
  );
  return rulesWith(tab, opens, changes);
}

/**
 * 「同一张」多选：在 `kind` 那一行勾上或去掉 `mate`，别的行跟着同步（同组就是同一张）。
 * 勾上时 mate 并进 kind 的组；mate 那组只有它自己、有固定住的卡，而 kind 的组还没有，
 * 就整组改用 mate 的组，沿用它的卡；两边都有，用 kind 的。去掉时 mate 单独一组。
 * @throws 两种场景没声明过、不都是「新增后固定」时
 */
export function rulesForSameCard(
  tab: JumpHolder,
  opens: OpensDeclaration,
  toggle: SameCardToggle,
): JumpRules {
  const { kind, mate } = toggle;
  assertDeclared(opens, [kind, mate]);
  const rule = ruleOf(tab, opens, kind);
  const mateRule = ruleOf(tab, opens, mate);
  if (rule?.target !== 'bound' || mateRule?.target !== 'bound') {
    throw new Error(`${kind} 和 ${mate} 都要是「新增后固定」才能进同一张`);
  }
  if (mateRule.group !== rule.group) {
    return rulesForJoining(tab, opens, { ...toggle, group: rule.group, mateGroup: mateRule.group });
  }
  const group = soloGroupOf(tab, opens, mate);
  return rulesWith(tab, opens, { [mate]: { target: 'bound', group } });
}
