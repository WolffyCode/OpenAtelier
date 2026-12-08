import { describe, expect, test } from 'vitest';
import { migrateRecords, WORKBENCH_STORAGE_SCHEMA, type StoredRecords } from '../schema.ts';
import { splitChatPlugins } from './v2-split-chat-plugins.ts';

// 第 1 版的记录照当时的样子手写：对话树和对话卡还在一个插件里，打开对话的场景借的是对话卡的组件类型
const OLD_TREE = 'openatelier.agents/tree';
const OLD_CHAT = 'openatelier.agents/chat';
const OLD_SCENE = OLD_CHAT;
const NEW_TREE = 'openatelier.agent-tree/tree';
const NEW_CHAT = 'openatelier.chat/chat';
const NEW_SCENE = 'openatelier.core/agent';
// 别的插件的组件和场景：迁移不该碰
const NOTE = 'alice.notes/note';
const NOTE_TEXT_SCENE = 'alice.notes/text';
const NOTE_WEB_SCENE = 'alice.notes/web';

const CANVAS_ID = 'canvas_1';
const RECT = { col: 0, row: 0, w: 6, h: 14 };
const CHAT_PARAMS = { hostId: 'host-1', agentId: '00000000-0000-4000-8000-000000000001' };

const META = { activeCanvasId: CANVAS_ID, canvasOrder: [CANVAS_ID], editorEpoch: 3 };

/** 一张画布：一张对话树卡（固定住了开对话的卡），一张卡里对话卡、别的组件、空白页签各一个。 */
function canvasWithConversations(ids: {
  readonly tree: string;
  readonly chat: string;
  readonly scene: string;
}) {
  return {
    id: CANVAS_ID,
    name: '工作',
    icon: 'square',
    scrollCol: 2,
    cards: [
      {
        id: 'card_tree',
        status: 'normal',
        rect: RECT,
        activeTabId: 'tab_tree',
        tabs: [
          {
            id: 'tab_tree',
            kind: 'content',
            component: ids.tree,
            params: {},
            jump: { [ids.scene]: { target: 'bound', group: ids.scene } },
            bound: { [ids.scene]: 'card_chat' },
          },
        ],
      },
      {
        id: 'card_chat',
        status: 'floating',
        box: { left: 0.1, top: 0.1, width: 0.5, height: 0.5 },
        activeTabId: 'tab_chat',
        tabs: [
          {
            id: 'tab_chat',
            kind: 'content',
            component: ids.chat,
            params: CHAT_PARAMS,
            // 分叉出来的新对话改成每次新开；别的场景跟它进同一组
            jump: {
              [ids.scene]: { target: 'new' },
              [NOTE_TEXT_SCENE]: { target: 'bound', group: ids.scene },
            },
          },
          {
            id: 'tab_note',
            kind: 'content',
            component: NOTE,
            params: { title: '笔记' },
            jump: { [NOTE_WEB_SCENE]: { target: 'bound', group: 'companion' } },
            bound: { companion: 'card_tree' },
          },
          { id: 'tab_blank', kind: 'blank' },
        ],
      },
    ],
  };
}

function tabStatesWith(ids: { readonly tree: string; readonly chat: string }) {
  return [
    {
      tabId: 'tab_tree',
      canvasId: CANVAS_ID,
      component: ids.tree,
      version: 2,
      state: { collapsed: [] },
    },
    {
      tabId: 'tab_chat',
      canvasId: CANVAS_ID,
      component: ids.chat,
      version: 1,
      state: { expandedKeys: ['a'] },
    },
    { tabId: 'tab_note', canvasId: CANVAS_ID, component: NOTE, version: 1, state: { text: '' } },
  ];
}

const OLD_IDS = { tree: OLD_TREE, chat: OLD_CHAT, scene: OLD_SCENE };
const NEW_IDS = { tree: NEW_TREE, chat: NEW_CHAT, scene: NEW_SCENE };

function recordsWith(ids: typeof OLD_IDS): StoredRecords {
  return {
    meta: META,
    canvases: [canvasWithConversations(ids)],
    tabStates: tabStatesWith(ids),
  };
}

describe('第 2 版：对话插件拆成对话树和对话', () => {
  test('组件类型、页签上按场景记的跳转规则和固定住的卡、页签内容的组件都换成新 id，别的原样', () => {
    expect(splitChatPlugins.migrate(recordsWith(OLD_IDS))).toEqual(recordsWith(NEW_IDS));
  });

  test('再迁一次不变：迁过的记录里没有旧 id', () => {
    const once = splitChatPlugins.migrate(recordsWith(OLD_IDS));
    expect(splitChatPlugins.migrate(once)).toEqual(once);
  });

  test('画布里没有这两种卡：原样', () => {
    const notes = {
      meta: META,
      canvases: [
        {
          id: CANVAS_ID,
          name: '笔记',
          icon: 'square',
          scrollCol: 0,
          cards: [
            {
              id: 'card_note',
              status: 'pinned',
              rect: RECT,
              activeTabId: 'tab_note',
              tabs: [{ id: 'tab_note', kind: 'content', component: NOTE, params: {} }],
            },
          ],
        },
      ],
      tabStates: [tabStatesWith(OLD_IDS)[2]],
    };
    expect(splitChatPlugins.migrate(notes)).toEqual(notes);
  });

  test('没有画布、认不出的记录：原样留着，不抛错，留给读的时候按坏数据处理', () => {
    const odd = {
      meta: undefined,
      canvases: [null, 'x', { id: CANVAS_ID, cards: 'not-a-list' }, { cards: [null, { tabs: 3 }] }],
      tabStates: [42, { tabId: 'tab_x', component: 7 }],
    };
    expect(splitChatPlugins.migrate(odd)).toEqual(odd);
    expect(splitChatPlugins.migrate({ meta: undefined, canvases: [], tabStates: [] })).toEqual({
      meta: undefined,
      canvases: [],
      tabStates: [],
    });
  });

  test('没写组件的页签和页签内容：迁完也没有 component 这一项，不多出一个空的', () => {
    const missing = {
      meta: undefined,
      canvases: [
        {
          id: CANVAS_ID,
          cards: [{ id: 'card_x', tabs: [{ id: 'tab_x', kind: 'content', params: {} }] }],
        },
      ],
      tabStates: [{ tabId: 'tab_x', canvasId: CANVAS_ID, version: 1, state: {} }],
    };
    // toStrictEqual 才分得出「没有这一项」和「这一项是 undefined」
    expect(splitChatPlugins.migrate(missing)).toStrictEqual(missing);
  });

  test('存储结构现在是第 2 版，从第 1 版升上来走的就是这一步', () => {
    expect(WORKBENCH_STORAGE_SCHEMA.version).toBe(2);
    expect(splitChatPlugins.toVersion).toBe(2);
    expect(migrateRecords(recordsWith(OLD_IDS), 1, WORKBENCH_STORAGE_SCHEMA)).toEqual(
      recordsWith(NEW_IDS),
    );
  });
});
