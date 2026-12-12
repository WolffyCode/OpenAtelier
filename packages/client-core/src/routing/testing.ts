import { cardIdSchema, tabIdSchema } from '@openatelier/sdk';
import type { CardId, OpensDeclaration, TabId } from '@openatelier/sdk';
import { canvasViewOf, DEFAULT_AREA, HOME_CAMERA, type CanvasView } from '../layout/world.ts';
import {
  requireTab,
  requireContentTab,
  type CanvasState,
  type JumpRule,
  type ContentTabState,
} from '../models/canvas-state.ts';
import { factoryRuleOf } from './jump-rules.ts';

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

/** 单测里画布看到的样子：镜头在原点、默认大小的画布区。 */
export const TEST_VIEW: CanvasView = canvasViewOf(HOME_CAMERA, DEFAULT_AREA);

/** 按名字起的卡片 id：`card_<名字>`。 */
export function cardId(name: string): CardId {
  return cardIdSchema.parse(`card_${name}`);
}

/** 按名字起的页签 id：`tab_<名字>`。 */
export function tabId(name: string): TabId {
  return tabIdSchema.parse(`tab_${name}`);
}

/** 一个页签：默认是链接页签；规则里「选择已有」的卡写卡的名字。 */
interface TabSpec {
  readonly name: string;
  readonly component?: string;
  readonly params?: { readonly title: string };
  readonly jump?: Readonly<Record<string, JumpRuleSpec>>;
}

/** 写用例时的规则：「选择已有」的卡写名字。 */
type JumpRuleSpec =
  | { readonly target: 'new' }
  | { readonly target: 'bound'; readonly group: string; readonly autoChanged?: true }
  | { readonly target: 'existing'; readonly card: string };

/** 一张卡：左上角在世界里的 `x`、`y`（默认 0），400 × 400 像素，里面一个跟卡同名的链接页签。 */
export interface CardSpec {
  readonly name: string;
  readonly x: number;
  readonly y?: number;
  readonly tabs?: readonly TabSpec[];
}

const CARD_PX = 400;

// 把用例里按名字写的规则换成真的规则
function ruleFrom(spec: JumpRuleSpec): JumpRule {
  return spec.target === 'existing' ? { target: 'existing', cardId: cardId(spec.card) } : spec;
}

function tabFrom(spec: TabSpec): ContentTabState {
  const jump = spec.jump === undefined ? {} : { jump: mapValues(spec.jump, ruleFrom) };
  return {
    id: tabId(spec.name),
    kind: 'content',
    component: spec.component ?? LINKS,
    params: spec.params ?? {},
    ...jump,
  };
}

function mapValues<Value, Mapped>(
  record: Readonly<Record<string, Value>>,
  map: (value: Value) => Mapped,
): Record<string, Mapped> {
  return Object.fromEntries(Object.entries(record).map(([key, value]) => [key, map(value)]));
}

/** 按描述搭一张画布；`groupCards` 是组 → 固定住的卡的名字。 */
export function canvasOf(
  cards: readonly CardSpec[],
  groupCards: Readonly<Record<string, string>> = {},
): CanvasState {
  return {
    camera: HOME_CAMERA,
    maximizedCardId: null,
    recentlyClosed: [],
    groupCards: mapValues(groupCards, cardId),
    cards: cards.map((spec, index) => {
      const tabs = (spec.tabs ?? [{ name: spec.name }]).map(tabFrom);
      const rect = { x: spec.x, y: spec.y ?? 0, w: CARD_PX, h: CARD_PX };
      return {
        id: cardId(spec.name),
        rect,
        z: index + 1,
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

/** 链接页签 `tabName` 上 `kind` 出厂那一组的 id（出厂组带页签 id，需求 0150）。 */
export function factoryGroupOf(tabName: string, kind: string): string {
  const rule = factoryRuleOf({ id: tabId(tabName) }, LINKS_OPENS, kind);
  if (rule?.target !== 'bound') {
    throw new Error(`链接页签的 ${kind} 出厂不是新增后固定`);
  }
  return rule.group;
}
