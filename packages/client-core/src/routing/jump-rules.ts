import type { CardId, OpenDefault, OpensDeclaration, TabId } from '@openatelier/sdk';
import { createGroupId } from '../ids.ts';
import type { CanvasState, CardState, ContentTabState, JumpRule } from '../models/canvas-state.ts';

// 页签跳转规则的纯逻辑（需求 0003、0150）：取规则、只存跟出厂默认不一样的、联动设置里的单选和「一起固定」的勾选。
// 规则存在页签上（场景 → 规则），「新增后固定」的组和组固定住的卡是整张画布一份：组里的功能可以在不同页签、不同卡上

/** 页签上跟跳转有关的：它是哪个页签、自己改过的规则。 */
export type JumpHolder = Pick<ContentTabState, 'id' | 'jump'>;

/** 一个页签自己改过的那套规则：场景 → 规则。 */
export type JumpRules = Readonly<Record<string, JumpRule>>;

/** 按组件 id 取它的 `opens`；组件没登记时返回 `undefined`。 */
export type OpensLookup = (componentId: string) => OpensDeclaration | undefined;

/** 画布上的一个功能：哪个页签的哪种场景。 */
export interface JumpFeature {
  readonly tabId: TabId;
  readonly kind: string;
}

/** 一个功能现在的样子，给联动面板读。 */
export interface JumpFeatureState extends JumpFeature {
  /** 功能所在的卡。 */
  readonly cardId: CardId;
  /** 现在用的规则：自己改过的 → 出厂默认。 */
  readonly rule: JumpRule;
  /** 出厂默认。 */
  readonly factory: JumpRule;
  /** 这个功能自己改过规则。 */
  readonly isChanged: boolean;
  /** 同组的别的功能，按画布上的顺序；不是「新增后固定」、或者组里只有它时是空的。 */
  readonly mates: readonly JumpFeature[];
  /**
   * 现在开到哪张卡：组固定住的、「选择已有」指定的，卡还在才算；每次新增、还没固定的是 `null`。「选择已有」指的卡
   * 已经关掉时也是 `null`（`rule` 还是那条，面板靠这两样说「原来选的卡已经关掉了」）。
   */
  readonly targetCardId: CardId | null;
}

/** 改规则交回的：要改的页签 → 它改完以后自己的那一套规则（只含跟出厂默认不一样的）；整份交给 `setJumpRules`。 */
export type JumpRuleChanges = Readonly<Record<TabId, JumpRules>>;

/** 联动设置里给一个功能选的目标：每次新增、新增后固定（单独一组）、选择已有（指定的卡）。 */
export type TargetChoice = JumpFeature &
  ({ readonly target: 'new' | 'bound' } | { readonly target: 'existing'; readonly cardId: CardId });

/** 「新增后跟别的一起固定」的勾选：`isTogether` 为真是把 `mate` 并进 `feature` 那组，假是把它拿出去单独一组。 */
export interface SameCardToggle {
  readonly feature: JumpFeature;
  readonly mate: JumpFeature;
  readonly isTogether: boolean;
}

// 出厂组 id 前面带上页签 id，两个同类页签的出厂组才不会撞在一起；页签 id 里没有这个字符，前缀就分得开
const FACTORY_GROUP_SEPARATOR = '#';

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
 * 出厂默认换成画布上的规则：「新增后固定」的组 id 是「页签 id + 声明的组名」，没写组名的用场景 id（需求 0150）。
 * 没声明过这种场景、声明的是设置里用的跳转时返回 `undefined`。
 */
export function factoryRuleOf(
  tab: Pick<ContentTabState, 'id'>,
  opens: OpensDeclaration,
  kind: string,
): JumpRule | undefined {
  const declared = declaredOpenOf(opens, kind);
  if (declared === undefined || declared.target === 'next') {
    return undefined;
  }
  if (declared.target === 'new') {
    return { target: 'new' };
  }
  const name = declared.group ?? kind;
  return { target: 'bound', group: `${tab.id}${FACTORY_GROUP_SEPARATOR}${name}` };
}

/** 页签自己给这种场景改过的规则；没改过（用出厂默认）时返回 `undefined`。 */
export function ownRuleOf(tab: JumpHolder, kind: string): JumpRule | undefined {
  return ownValue(tab.jump, kind);
}

/** 页签对这种场景现在用的规则：自己改过的 → 出厂默认。 */
export function ruleOf(
  tab: JumpHolder,
  opens: OpensDeclaration,
  kind: string,
): JumpRule | undefined {
  return ownRuleOf(tab, kind) ?? factoryRuleOf(tab, opens, kind);
}

/** 这一组固定住的卡；还没固定过、固定的卡已经不在了时返回 `undefined`。 */
export function groupCardOf(state: CanvasState, group: string): CardId | undefined {
  const cardId = ownValue(state.groupCards, group);
  return cardId !== undefined && state.cards.some((card) => card.id === cardId)
    ? cardId
    : undefined;
}

// 不是「新增后固定」的功能没有组，也就没有固定住的卡
function hasGroupCard(state: CanvasState, group: string | undefined): boolean {
  return group !== undefined && groupCardOf(state, group) !== undefined;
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
      const factory = factoryRuleOf(tab, opens, kind);
      return factory === undefined || !isSameRule(rule, factory);
    }),
  );
}

/** 一个页签里「新增后固定」的各组：组 id → 这个页签里组里的场景，都按 `opens` 声明的顺序。 */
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

/** 线和组的颜色：按 `opens` 声明的顺序，第几种取调色板的第几色；这个页签里同组的取组里第一种的。 */
export function colorSlotOf(tab: JumpHolder, opens: OpensDeclaration, kind: string): number {
  const rule = ruleOf(tab, opens, kind);
  const members = rule?.target === 'bound' ? boundGroupsOf(tab, opens).get(rule.group) : undefined;
  const leader = members?.[0] ?? kind;
  return Object.keys(opens).indexOf(leader);
}

/** 画布上的一个功能和它所在的页签、卡、组件的 `opens`、现在用的规则。 */
interface PlacedFeature {
  readonly card: CardState;
  readonly tab: ContentTabState;
  readonly opens: OpensDeclaration;
  readonly kind: string;
  readonly rule: JumpRule;
  readonly factory: JumpRule;
}

// 画布上每个功能：按卡、页签、opens 声明的顺序；组件没登记、设置里用的跳转不算
function placedFeaturesOf(state: CanvasState, opensOf: OpensLookup): PlacedFeature[] {
  return state.cards.flatMap((card) =>
    card.tabs.flatMap((tab) => {
      const opens = tab.kind === 'content' ? opensOf(tab.component) : undefined;
      if (tab.kind !== 'content' || opens === undefined) {
        return [];
      }
      return Object.keys(opens).flatMap((kind) => {
        const factory = factoryRuleOf(tab, opens, kind);
        if (factory === undefined) {
          return [];
        }
        return [{ card, tab, opens, kind, rule: ownRuleOf(tab, kind) ?? factory, factory }];
      });
    }),
  );
}

function groupOf(placed: PlacedFeature): string | undefined {
  return placed.rule.target === 'bound' ? placed.rule.group : undefined;
}

// 组 id → 组里的功能，按画布上的顺序
function groupMembersOf(features: readonly PlacedFeature[]): Map<string, PlacedFeature[]> {
  const groups = new Map<string, PlacedFeature[]>();
  for (const placed of features) {
    const group = groupOf(placed);
    if (group !== undefined) {
      groups.set(group, [...(groups.get(group) ?? []), placed]);
    }
  }
  return groups;
}

function targetCardIdOf(state: CanvasState, rule: JumpRule): CardId | null {
  if (rule.target === 'bound') {
    return groupCardOf(state, rule.group) ?? null;
  }
  const isLive = rule.target === 'existing' && state.cards.some((card) => card.id === rule.cardId);
  return isLive ? rule.cardId : null;
}

/**
 * 画布上所有的功能现在的样子（需求 0150）：按卡的顺序、卡里页签的顺序、组件声明场景的顺序；只列画布上用的
 * （出厂默认是每次新增、新增后固定的），组件没登记的页签不列。
 */
export function jumpFeaturesOf(state: CanvasState, opensOf: OpensLookup): JumpFeatureState[] {
  const features = placedFeaturesOf(state, opensOf);
  const groups = groupMembersOf(features);
  return features.map((placed) => {
    const group = groupOf(placed);
    const members = group === undefined ? [] : (groups.get(group) ?? []);
    return {
      tabId: placed.tab.id,
      kind: placed.kind,
      cardId: placed.card.id,
      rule: placed.rule,
      factory: placed.factory,
      isChanged: ownRuleOf(placed.tab, placed.kind) !== undefined,
      mates: members
        .filter((member) => member !== placed)
        .map((member) => ({ tabId: member.tab.id, kind: member.kind })),
      targetCardId: targetCardIdOf(state, placed.rule),
    };
  });
}

function requireFeature(features: readonly PlacedFeature[], feature: JumpFeature): PlacedFeature {
  const placed = features.find(
    (each) => each.tab.id === feature.tabId && each.kind === feature.kind,
  );
  if (placed === undefined) {
    throw new Error(`画布上没有页签 ${feature.tabId} 打开 ${feature.kind} 的功能`);
  }
  return placed;
}

// 单独一组：出厂那组现在没别人用就回出厂那组（「改过」跟着消失），否则新起一组
function soloGroupOf(features: readonly PlacedFeature[], placed: PlacedFeature): string {
  const { factory } = placed;
  if (factory.target !== 'bound') {
    return createGroupId();
  }
  const isFactoryGroupTaken = features.some(
    (other) => other !== placed && groupOf(other) === factory.group,
  );
  return isFactoryGroupTaken ? createGroupId() : factory.group;
}

// 几个功能都改成同一条规则，按页签合成每个页签改完以后的那一套
function changesFor(movers: readonly PlacedFeature[], rule: JumpRule): JumpRuleChanges {
  const byTab = new Map<TabId, { placed: PlacedFeature; changes: Record<string, JumpRule> }>();
  for (const mover of movers) {
    const entry = byTab.get(mover.tab.id) ?? { placed: mover, changes: {} };
    entry.changes[mover.kind] = rule;
    byTab.set(mover.tab.id, entry);
  }
  return Object.fromEntries(
    [...byTab].map(([tabId, { placed, changes }]) => [
      tabId,
      rulesWith(placed.tab, placed.opens, changes),
    ]),
  );
}

/**
 * 联动设置里给一个功能选了目标（每次新增、新增后固定、选择已有），算出要改的页签。改成「新增后固定」时单独一组：
 * 它已经单独一组时组不变（固定住的卡也不动），只去掉「自动改的」标记；原来跟别的一起固定的，拿出来单独一组，下次新开。
 * 选的就是现在的样子时交回 `{}`。
 * @throws 画布上没有这个功能时
 */
export function rulesForChoice(
  state: CanvasState,
  opensOf: OpensLookup,
  choice: TargetChoice,
): JumpRuleChanges {
  const features = placedFeaturesOf(state, opensOf);
  const placed = requireFeature(features, choice);
  const rule = chosenRuleOf(features, placed, choice);
  return isSameRule(rule, placed.rule) ? {} : changesFor([placed], rule);
}

/**
 * 「选择已有」的卡不在了、自动改成的「新增后固定」，用户点了「知道了」：只去掉这个功能规则上「自动改的」标记，
 * 组和组固定住的卡都不动——自动改完以后它可能又跟别的一起固定了，不能像再选一次「新增后固定」那样拿出来单独一组。
 * 没有标记交回 `{}`。
 * @throws 画布上没有这个功能时
 */
export function rulesForDismissingAutoChange(
  state: CanvasState,
  opensOf: OpensLookup,
  feature: JumpFeature,
): JumpRuleChanges {
  const placed = requireFeature(placedFeaturesOf(state, opensOf), feature);
  const { rule } = placed;
  if (rule.target !== 'bound' || rule.autoChanged !== true) {
    return {};
  }
  return changesFor([placed], { target: 'bound', group: rule.group });
}

function chosenRuleOf(
  features: readonly PlacedFeature[],
  placed: PlacedFeature,
  choice: TargetChoice,
): JumpRule {
  if (choice.target === 'existing') {
    return { target: 'existing', cardId: choice.cardId };
  }
  if (choice.target === 'new') {
    return { target: 'new' };
  }
  const group = groupOf(placed);
  const hasMates =
    group !== undefined && features.some((other) => other !== placed && groupOf(other) === group);
  const keptGroup = group !== undefined && !hasMates ? group : undefined;
  return { target: 'bound', group: keptGroup ?? soloGroupOf(features, placed) };
}

// 勾上：mate 并进 feature 那组。feature 还不是「新增后固定」的，先单独成组；mate 那组只有它自己、有固定住的卡，
// 而 feature 那组还没有，就整组改用 mate 的组、沿用它的卡；两边都有，用 feature 的
function rulesForJoining(
  state: CanvasState,
  features: readonly PlacedFeature[],
  pair: { readonly feature: PlacedFeature; readonly mate: PlacedFeature },
): JumpRuleChanges {
  const groups = groupMembersOf(features);
  const featureGroup = groupOf(pair.feature);
  const mateGroup = groupOf(pair.mate);
  const featureMembers =
    featureGroup === undefined ? [pair.feature] : (groups.get(featureGroup) ?? []);
  const isMateAlone = mateGroup !== undefined && groups.get(mateGroup)?.length === 1;
  const canTakeMateCard = isMateAlone && hasGroupCard(state, mateGroup);
  if (canTakeMateCard && !hasGroupCard(state, featureGroup)) {
    return changesFor(featureMembers, { target: 'bound', group: mateGroup });
  }
  const group = featureGroup ?? soloGroupOf(features, pair.feature);
  const movers = featureGroup === undefined ? [pair.feature, pair.mate] : [pair.mate];
  return changesFor(movers, { target: 'bound', group });
}

/**
 * 「新增后跟别的一起固定」的勾选（需求 0150）：`feature`、`mate` 可以在画布上任意两个页签上。勾上时 mate 并进
 * feature 那组（mate 是每次新增、选择已有的，也改成跟这一组）；去掉时 mate 单独一组。已经是要的样子（勾上时 mate
 * 已经在这组、去掉时它本来就不在）交回 `{}`。
 * @throws 画布上没有这两个功能、两个是同一个功能时
 */
export function rulesForSameCard(
  state: CanvasState,
  opensOf: OpensLookup,
  toggle: SameCardToggle,
): JumpRuleChanges {
  const features = placedFeaturesOf(state, opensOf);
  const feature = requireFeature(features, toggle.feature);
  const mate = requireFeature(features, toggle.mate);
  if (feature === mate) {
    throw new Error(`页签 ${feature.tab.id} 的 ${feature.kind} 不能跟自己一起固定`);
  }
  const featureGroup = groupOf(feature);
  const isTogetherNow = featureGroup !== undefined && groupOf(mate) === featureGroup;
  if (toggle.isTogether === isTogetherNow) {
    return {};
  }
  if (toggle.isTogether) {
    return rulesForJoining(state, features, { feature, mate });
  }
  return changesFor([mate], { target: 'bound', group: soloGroupOf(features, mate) });
}
