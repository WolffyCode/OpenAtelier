import type { CardId, OpensDeclaration, TabId } from '@openatelier/sdk';
import { cardIdSchema, tabIdSchema } from '../ids.ts';
import {
  requireTab,
  requireContentTab,
  type CanvasState,
  type JumpRule,
  type ContentTabState,
} from '../models/canvas-state.ts';

// 跳转规则单测共用的画布：卡和页签都按名字起 id，规则里的卡也按名字写

/** 示例场景：文本。 */
export const TEXT = 'openatelier.test/text';
/** 示例场景：网页。 */
export const WEB = 'openatelier.test/web';
/** 示例场景：agent。 */
export const AGENT = 'openatelier.test/agent';

/** 链接页签的组件。 */
const LINKS = 'openatelier.test/links';
/** 链接页签的 `opens`：文本、网页出厂在同一组 companion，agent 单独一组。 */
export const LINKS_OPENS: OpensDeclaration = {
  [TEXT]: { target: 'bound', group: 'companion' },
  [WEB]: { target: 'bound', group: 'companion' },
  [AGENT]: { target: 'bound' },
};

/** 只接东西、不打开东西的组件。 */
export const VIEWER = 'openatelier.test/viewer';

/** 按组件 id 取 `opens`：链接页签有，别的没有。 */
export function opensOf(componentId: string): OpensDeclaration | undefined {
  return componentId === LINKS ? LINKS_OPENS : undefined;
}

/** 按名字起的卡片 id：`card_<名字>`。 */
export function cardId(name: string): CardId {
  return cardIdSchema.parse(`card_${name}`);
}

/** 按名字起的页签 id：`tab_<名字>`。 */
export function tabId(name: string): TabId {
  return tabIdSchema.parse(`tab_${name}`);
}

/** 一个页签：默认是链接页签；规则里「选择已有」的卡、固定住的卡都写卡的名字。 */
interface TabSpec {
  readonly name: string;
  readonly component?: string;
  readonly params?: { readonly title: string };
  readonly jump?: Readonly<Record<string, JumpRuleSpec>>;
  readonly bound?: Readonly<Record<string, string>>;
}

/** 写用例时的规则：「选择已有」的卡写名字。 */
type JumpRuleSpec =
  | { readonly target: 'new' }
  | { readonly target: 'bound'; readonly group: string; readonly autoChanged?: true }
  | { readonly target: 'existing'; readonly card: string };

/** 一张普通卡：默认在第一行、8 列 × 8 行，里面一个跟卡同名的链接页签。 */
export interface CardSpec {
  readonly name: string;
  readonly col: number;
  readonly row?: number;
  readonly tabs?: readonly TabSpec[];
}

const CARD_SIZE = 8;

// 把用例里按名字写的规则换成真的规则
function ruleFrom(spec: JumpRuleSpec): JumpRule {
  return spec.target === 'existing' ? { target: 'existing', cardId: cardId(spec.card) } : spec;
}

function tabFrom(spec: TabSpec): ContentTabState {
  const jump = spec.jump === undefined ? {} : { jump: mapValues(spec.jump, ruleFrom) };
  const bound = spec.bound === undefined ? {} : { bound: mapValues(spec.bound, cardId) };
  return {
    id: tabId(spec.name),
    kind: 'content',
    component: spec.component ?? LINKS,
    params: spec.params ?? {},
    ...jump,
    ...bound,
  };
}

function mapValues<Value, Mapped>(
  record: Readonly<Record<string, Value>>,
  map: (value: Value) => Mapped,
): Record<string, Mapped> {
  return Object.fromEntries(Object.entries(record).map(([key, value]) => [key, map(value)]));
}

/** 按描述搭一张画布。 */
export function canvasOf(cards: readonly CardSpec[], scrollCol = 0): CanvasState {
  return {
    scrollCol,
    maximizedCardId: null,
    cards: cards.map((spec) => {
      const tabs = (spec.tabs ?? [{ name: spec.name }]).map(tabFrom);
      const rect = { col: spec.col, row: spec.row ?? 0, w: CARD_SIZE, h: CARD_SIZE };
      return {
        id: cardId(spec.name),
        status: 'normal',
        rect,
        tabs,
        activeTabId: tabs[0]?.id ?? tabId(spec.name),
      };
    }),
  };
}

/** 按名字取页签。 */
export function tabNamed(state: CanvasState, name: string): ContentTabState {
  return requireContentTab(state, tabId(name));
}

/** 页签现在在哪张卡里。 */
export function cardIdOfTab(state: CanvasState, name: string): CardId {
  return requireTab(state, tabId(name)).card.id;
}
