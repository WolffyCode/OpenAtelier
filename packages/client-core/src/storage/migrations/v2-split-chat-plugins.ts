import type { StorageMigration, StoredRecords } from '../schema.ts';

// 需求 0119：对话树和对话卡从一个插件拆成两个，组件类型换了 id；打开对话的场景原来借对话卡的组件类型，
// 换成核心定义的场景。迁移是这一版的历史记录，写的是当时的 id，迁完程序里不再认旧的

const RENAMED_COMPONENTS: ReadonlyMap<string, string> = new Map([
  ['openatelier.agents/tree', 'openatelier.agent-tree/tree'],
  ['openatelier.agents/chat', 'openatelier.chat/chat'],
]);
const OLD_AGENT_SCENE = 'openatelier.agents/chat';
const AGENT_SCENE = 'openatelier.core/agent';

type Fields = Readonly<Record<string, unknown>>;

function isFields(value: unknown): value is Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 记录上的组件 id 换成新的；没写组件、不是字符串的原样，不添出这一项。 */
function withRenamedComponent(record: Fields): Fields {
  const component = record['component'];
  if (typeof component !== 'string') {
    return record;
  }
  return { ...record, component: RENAMED_COMPONENTS.get(component) ?? component };
}

function renamedScene(scene: string): string {
  return scene === OLD_AGENT_SCENE ? AGENT_SCENE : scene;
}

// 「新增后固定」没写组的场景，组 id 就是场景 id，所以规则里的组和固定住的卡的键也跟着换
function renamedJumpRule(rule: unknown): unknown {
  if (!isFields(rule) || typeof rule['group'] !== 'string') {
    return rule;
  }
  return { ...rule, group: renamedScene(rule['group']) };
}

/** 按场景或组记的一张表（`jump`、`bound`）：键换成新场景，值交给 `renameValue`。 */
function renamedSceneTable(table: unknown, renameValue: (value: unknown) => unknown): unknown {
  if (!isFields(table)) {
    return table;
  }
  return Object.fromEntries(
    Object.entries(table).map(([key, value]) => [renamedScene(key), renameValue(value)]),
  );
}

function renamedTab(tab: unknown): unknown {
  if (!isFields(tab) || tab['kind'] !== 'content') {
    return tab;
  }
  const renamed: Record<string, unknown> = { ...withRenamedComponent(tab) };
  if ('jump' in tab) {
    renamed['jump'] = renamedSceneTable(tab['jump'], renamedJumpRule);
  }
  if ('bound' in tab) {
    renamed['bound'] = renamedSceneTable(tab['bound'], (cardId) => cardId);
  }
  return renamed;
}

function renamedCard(card: unknown): unknown {
  if (!isFields(card) || !Array.isArray(card['tabs'])) {
    return card;
  }
  return { ...card, tabs: card['tabs'].map(renamedTab) };
}

function renamedCanvas(canvas: unknown): unknown {
  if (!isFields(canvas) || !Array.isArray(canvas['cards'])) {
    return canvas;
  }
  return { ...canvas, cards: canvas['cards'].map(renamedCard) };
}

function renamedTabState(tabState: unknown): unknown {
  return isFields(tabState) ? withRenamedComponent(tabState) : tabState;
}

/**
 * 升到第 2 版：画布上页签的组件、页签按场景记的跳转规则和固定住的卡、页签内容记录的组件，旧 id 换成新的。
 * 认不出结构的记录原样留着，读的时候按坏数据处理。
 */
export const splitChatPlugins: StorageMigration = {
  toVersion: 2,
  migrate: (records: StoredRecords): StoredRecords => ({
    meta: records.meta,
    canvases: records.canvases.map(renamedCanvas),
    tabStates: records.tabStates.map(renamedTabState),
  }),
};
