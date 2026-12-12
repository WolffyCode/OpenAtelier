import { agentIdSchema, hostIdSchema, workspaceIdSchema } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import {
  chatOpeningOf,
  chatParamsSchema,
  isInputWantedOn,
  savedConversationOf,
} from './chat-opening.ts';
import { TEST_AGENT_ID, TEST_HOST, conversationOf } from './chat-test-data.ts';

const OTHER_HOST = hostIdSchema.parse('host-2');
const SENT_AGENT_ID = agentIdSchema.parse('00000000-0000-4000-8000-000000000077');
const NOTES = workspaceIdSchema.parse('ws-notes');
const KEY = { hostId: TEST_HOST, agentId: TEST_AGENT_ID };
const FROM_GRID = {};
const EMPTY_DRAFT = { text: '', images: [], attachments: [], workspaceId: null, choice: null };

describe('agent对话框打开时显示哪个对话（需求 0127、0136）', () => {
  test('params 两项都给（从 agent对话树、分叉打开）、卡上什么都没记：就是那个对话', () => {
    expect(chatOpeningOf(KEY, null, TEST_HOST)).toEqual({
      kind: 'conversation',
      key: KEY,
      saved: null,
    });
  });

  test('宫格里刚加的（params 是 {}、什么都没记）：在本机 host 上开一份新草稿，不放项目', () => {
    expect(chatOpeningOf(FROM_GRID, null, TEST_HOST)).toEqual({
      kind: 'draft',
      hostId: TEST_HOST,
      workspaceId: null,
    });
  });

  test('卡上记了对话（发出过第一条）：重开时打开记下的那个，宫格里加的、从树上开的都一样', () => {
    const saved = { hostId: OTHER_HOST, agentId: SENT_AGENT_ID, workspaceId: null };
    const expected = {
      kind: 'conversation',
      key: { hostId: OTHER_HOST, agentId: SENT_AGENT_ID },
      saved,
    };
    expect(chatOpeningOf(FROM_GRID, saved, TEST_HOST)).toEqual(expected);
    expect(chatOpeningOf(KEY, saved, TEST_HOST)).toEqual(expected);
  });

  test('从树上、分叉开的草稿没发就刷新：在 params 那台 host、记下的目录上再开一份新草稿，不去认旧的草稿 id', () => {
    const saved = { hostId: OTHER_HOST, agentId: null, workspaceId: NOTES };
    const params = { hostId: OTHER_HOST, agentId: TEST_AGENT_ID };
    expect(chatOpeningOf(params, saved, TEST_HOST)).toEqual({
      kind: 'draft',
      hostId: OTHER_HOST,
      workspaceId: NOTES,
    });
  });

  test('宫格里加的、没发过：重开时再开一份新草稿；本机已经连上就开在本机，别的 host 上记下的目录不带', () => {
    const saved = { hostId: OTHER_HOST, agentId: null, workspaceId: NOTES };
    expect(chatOpeningOf(FROM_GRID, saved, TEST_HOST)).toEqual({
      kind: 'draft',
      hostId: TEST_HOST,
      workspaceId: null,
    });
  });

  test('宫格里加的、没发过、选了目录：本机就是记下的那台，目录带上', () => {
    const saved = { hostId: TEST_HOST, agentId: null, workspaceId: NOTES };
    expect(chatOpeningOf(FROM_GRID, saved, TEST_HOST)).toEqual({
      kind: 'draft',
      hostId: TEST_HOST,
      workspaceId: NOTES,
    });
  });

  test('刷新时本机还没连上：草稿开在记下的那台 host 上，不等', () => {
    const saved = { hostId: TEST_HOST, agentId: null, workspaceId: null };
    expect(chatOpeningOf(FROM_GRID, saved, null)).toEqual({
      kind: 'draft',
      hostId: TEST_HOST,
      workspaceId: null,
    });
  });

  test('本机一次都没连上过、也没记下 host：报错，说清要等本机连上', () => {
    expect(() => chatOpeningOf(FROM_GRID, null, null)).toThrow(/本机 host 还没连上过/u);
  });

  test('params 收 {}（宫格建页签时外壳给的）和两项都给的；只给一项是写错了，不收', () => {
    expect(chatParamsSchema.parse({})).toEqual({});
    expect(chatParamsSchema.parse(KEY)).toEqual(KEY);
    expect(chatParamsSchema.safeParse({ hostId: TEST_HOST }).success).toBe(false);
    expect(chatParamsSchema.safeParse({ agentId: TEST_AGENT_ID }).success).toBe(false);
  });
});

describe('一打开焦点要不要进输入框（需求 0127）', () => {
  test('宫格里刚加的新草稿要；刷新恢复的（带着存档、草稿还没发）不抢；打开已有对话的不由这里给', () => {
    expect(isInputWantedOn(chatOpeningOf(FROM_GRID, null, TEST_HOST), false)).toBe(true);
    const unsent = { hostId: TEST_HOST, agentId: null, workspaceId: null };
    expect(isInputWantedOn(chatOpeningOf(FROM_GRID, unsent, TEST_HOST), true)).toBe(false);
    expect(isInputWantedOn(chatOpeningOf(KEY, unsent, TEST_HOST), true)).toBe(false);
    expect(isInputWantedOn(chatOpeningOf(KEY, null, TEST_HOST), false)).toBe(false);
  });
});

describe('卡自己记下的对话（需求 0127、0136）', () => {
  const draftRecord = { hostId: TEST_HOST, agentId: null, workspaceId: null };

  test('显示的是草稿：记开在哪台 host、此刻选的目录，不管原来记了什么、是不是宫格里加的', () => {
    const draft = conversationOf({ phase: 'draft', draft: { ...EMPTY_DRAFT, workspaceId: NOTES } });
    const expected = { hostId: TEST_HOST, agentId: null, workspaceId: NOTES };
    expect(savedConversationOf(draftRecord, KEY, draft)).toEqual(expected);
    expect(savedConversationOf(null, KEY, draft)).toEqual(expected);
  });

  test('正在建、还没拿到：照旧', () => {
    expect(savedConversationOf(draftRecord, KEY, conversationOf({ phase: 'creating' }))).toBe(
      draftRecord,
    );
    expect(savedConversationOf(draftRecord, KEY, undefined)).toBe(draftRecord);
  });

  test('后台有了（建出来了）：记上是哪个对话；之后不在了也不改回去', () => {
    const started = savedConversationOf(draftRecord, KEY, conversationOf({ phase: 'live' }));
    expect(started).toEqual({ ...KEY, workspaceId: null });
    expect(savedConversationOf(started, KEY, conversationOf({ phase: 'missing' }))).toBe(started);
  });

  test('打开的本来就是后台有的对话：一直不记', () => {
    expect(savedConversationOf(null, KEY, conversationOf({ phase: 'live' }))).toBeNull();
    expect(savedConversationOf(null, KEY, conversationOf({ phase: 'missing' }))).toBeNull();
  });
});
