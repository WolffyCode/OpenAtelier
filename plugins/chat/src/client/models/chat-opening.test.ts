import { agentIdSchema, hostIdSchema } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import {
  chatOpeningOf,
  chatParamsSchema,
  gridConversationOf,
  isInputWantedOn,
} from './chat-opening.ts';
import { TEST_AGENT_ID, TEST_HOST } from './chat-test-data.ts';

const OTHER_HOST = hostIdSchema.parse('host-2');
const SENT_AGENT_ID = agentIdSchema.parse('00000000-0000-4000-8000-000000000077');
const KEY = { hostId: TEST_HOST, agentId: TEST_AGENT_ID };
const FROM_GRID = {};

describe('agent对话框打开时显示哪个对话（需求 0127）', () => {
  test('params 两项都给（从 agent对话树、分叉打开）：就是那个对话，不算宫格里加的', () => {
    expect(chatOpeningOf(KEY, null, TEST_HOST)).toEqual({
      kind: 'conversation',
      key: KEY,
      gridConversation: null,
    });
  });

  test('宫格里刚加的（params 是 {}、什么都没记）：在本机 host 上开一份新草稿，记下开在哪台上', () => {
    expect(chatOpeningOf(FROM_GRID, null, TEST_HOST)).toEqual({
      kind: 'draft',
      hostId: TEST_HOST,
      gridConversation: { hostId: TEST_HOST, agentId: null },
    });
  });

  test('宫格里加的、发出过第一条：重开时打开记下的那个对话，不再开草稿', () => {
    const saved = { hostId: OTHER_HOST, agentId: SENT_AGENT_ID };
    expect(chatOpeningOf(FROM_GRID, saved, TEST_HOST)).toEqual({
      kind: 'conversation',
      key: saved,
      gridConversation: saved,
    });
  });

  test('宫格里加的、没发过：重开时再开一份新草稿；本机已经连上就开在本机', () => {
    const saved = { hostId: OTHER_HOST, agentId: null };
    expect(chatOpeningOf(FROM_GRID, saved, TEST_HOST)).toEqual({
      kind: 'draft',
      hostId: TEST_HOST,
      gridConversation: { hostId: TEST_HOST, agentId: null },
    });
  });

  test('刷新时本机还没连上：草稿开在记下的那台 host 上，不等', () => {
    const saved = { hostId: TEST_HOST, agentId: null };
    expect(chatOpeningOf(FROM_GRID, saved, null)).toEqual({
      kind: 'draft',
      hostId: TEST_HOST,
      gridConversation: saved,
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
    const unsent = { hostId: TEST_HOST, agentId: null };
    expect(isInputWantedOn(chatOpeningOf(FROM_GRID, unsent, TEST_HOST), true)).toBe(false);
    expect(isInputWantedOn(chatOpeningOf(KEY, null, TEST_HOST), false)).toBe(false);
  });
});

describe('宫格里加的卡记下的对话（需求 0127）', () => {
  const draftRecord = { hostId: TEST_HOST, agentId: null };

  test('还在草稿、正在建：只记 host', () => {
    expect(gridConversationOf(draftRecord, KEY, 'draft')).toBe(draftRecord);
    expect(gridConversationOf(draftRecord, KEY, 'creating')).toBe(draftRecord);
    expect(gridConversationOf(draftRecord, KEY, undefined)).toBe(draftRecord);
  });

  test('后台有了（建出来了）：记上是哪个对话；之后不在了也不改回去', () => {
    const started = gridConversationOf(draftRecord, KEY, 'live');
    expect(started).toEqual(KEY);
    expect(gridConversationOf(started, KEY, 'missing')).toBe(started);
  });

  test('不是宫格里加的：一直不记', () => {
    expect(gridConversationOf(null, KEY, 'live')).toBeNull();
  });
});
