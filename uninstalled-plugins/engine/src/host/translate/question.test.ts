import { describe, expect, test } from 'vitest';
import { toChatItem } from './chat-item.ts';
import type { EngineItem } from './engine-shapes.ts';
import { TimelineProjection } from './projection.ts';

type ToolCall = Extract<EngineItem, { type: 'tool_call' }>;

const row = { provider: 'claude', turnId: 't1', timestamp: 'now', seqStart: 4, seqEnd: 6 };

function translate(item: ToolCall) {
  const logs: string[] = [];
  const chatItem = toChatItem({ ...row, item }, 'ep', (message) => logs.push(message));
  return { chatItem, logs };
}

// claude 的 AskUserQuestion：模型给的入参原样留在 unknown 细节的 input 里
const claudeInput = {
  questions: [
    {
      question: 'Which database should we use?',
      header: 'Database',
      options: [
        { label: 'Postgres', description: 'Relational' },
        { label: 'SQLite', description: 42, preview: 'file.db' },
      ],
      multiSelect: false,
    },
    {
      question: 'Which features, "core" included?',
      header: 'Features',
      options: [{ label: 'Auth' }, { label: 'Search' }],
      multiSelect: true,
    },
  ],
};

const expectedQuestions = [
  {
    question: 'Which database should we use?',
    header: 'Database',
    options: [
      { label: 'Postgres', description: 'Relational' },
      { label: 'SQLite', preview: 'file.db' },
    ],
    multiSelect: false,
  },
  {
    question: 'Which features, "core" included?',
    header: 'Features',
    options: [{ label: 'Auth' }, { label: 'Search' }],
    multiSelect: true,
  },
];

function claudeCall(status: ToolCall['status'], output: unknown, error: unknown = null): ToolCall {
  return {
    type: 'tool_call',
    callId: 'toolu_1',
    name: 'AskUserQuestion',
    status,
    error,
    detail: { type: 'unknown', input: claudeInput, output },
  };
}

// 问题缺短标题，按引擎界面的表单解析不了
function claudeCallWithoutHeader(status: ToolCall['status']): ToolCall {
  return {
    ...claudeCall(status, null),
    detail: { type: 'unknown', input: { questions: [{ question: 'no header' }] }, output: null },
  };
}

// claude 回给模型的文字：答案按问题全文写成 "问题"="答案"，几题之间用 ", " 隔开
const CLAUDE_ANSWER_TEXT =
  'User has answered your questions: "Which database should we use?"="Postgres", ' +
  '"Which features, "core" included?"="Auth, Search". ' +
  "You can now continue with the user's answers in mind.";

describe('claude 的提问', () => {
  test('还没答：翻成 tool.question，问题照引擎界面的表单字段，答案为 null', () => {
    const { chatItem, logs } = translate(claudeCall('running', null));
    expect(chatItem).toMatchObject({
      kind: 'tool.question',
      data: {
        callId: 'toolu_1',
        name: 'AskUserQuestion',
        status: 'running',
        error: null,
        detail: { questions: expectedQuestions, answers: null },
      },
    });
    expect(logs).toEqual([]);
  });

  test('答完：答案从 claude 的回复文字里按问题全文拆出来，问题里带引号和逗号也拆得对', () => {
    const { chatItem } = translate(claudeCall('completed', { output: CLAUDE_ANSWER_TEXT }));
    expect(chatItem?.data).toMatchObject({
      status: 'completed',
      detail: { answers: ['Postgres', 'Auth, Search'] },
    });
  });

  test('回复文字里找不到的那一题答案为 null；回复不是文字时每题都是 null', () => {
    const partial = 'User has answered your questions: "Which database should we use?"="SQLite".';
    expect(translate(claudeCall('completed', partial)).chatItem?.data).toMatchObject({
      detail: { answers: ['SQLite', null] },
    });
    expect(translate(claudeCall('completed', { other: 1 })).chatItem?.data).toMatchObject({
      detail: { answers: [null, null] },
    });
  });

  test('被拒：照旧是提问，答案为 null，错误原样带着', () => {
    const { chatItem } = translate(claudeCall('failed', null, { message: 'denied' }));
    expect(chatItem).toMatchObject({
      kind: 'tool.question',
      data: { status: 'failed', error: { message: 'denied' }, detail: { answers: null } },
    });
  });

  test('问题列表解析不了：照旧落到 tool.unknown；结束时还认不出才记日志', async () => {
    const settled = translate(claudeCallWithoutHeader('completed'));
    expect(settled.chatItem?.kind).toBe('tool.unknown');
    expect(settled.logs).toHaveLength(1);
    const empty = translate({
      ...claudeCallWithoutHeader('completed'),
      detail: { type: 'unknown', input: { questions: [] }, output: null },
    });
    expect(empty.chatItem?.kind).toBe('tool.unknown');
  });

  test('运行中入参还在流进来（引擎每收到一段推一行半截的）：先落到 tool.unknown，不记日志', () => {
    const streaming = translate({
      ...claudeCall('running', null),
      detail: { type: 'unknown', input: { questions: [{ question: 'Whi' }] }, output: null },
    });
    expect(streaming.chatItem?.kind).toBe('tool.unknown');
    expect(streaming.logs).toEqual([]);
  });
});

// codex 的 request_user_input：细节是排好版的文字，结构化的问题和答案在 metadata 里
const codexQuestions = [
  {
    id: 'q_db',
    header: 'Database',
    question: 'Which database?',
    options: [{ label: 'Postgres', description: 'Relational' }, { label: 'SQLite' }],
  },
  {
    id: 'q_features',
    header: 'Features',
    question: 'Which features?',
    options: [{ label: 'Auth' }, { label: 'Search' }],
    multiSelect: true,
  },
  { id: 'q_name', header: 'Name', question: 'Project name?', options: [], isOther: true },
];

function codexCall(status: ToolCall['status'], answers?: Record<string, string[]>): ToolCall {
  return {
    type: 'tool_call',
    callId: 'call_1',
    name: 'request_user_input',
    status,
    error: status === 'failed' ? { message: 'Question dismissed' } : null,
    detail: { type: 'plain_text', text: 'Database: Which database?', icon: 'brain' },
    metadata: { questions: codexQuestions, ...(answers === undefined ? {} : { answers }) },
  };
}

describe('codex 的提问', () => {
  test('还没答：问题从 metadata 里读，答案为 null', () => {
    const { chatItem } = translate(codexCall('running'));
    expect(chatItem).toMatchObject({
      kind: 'tool.question',
      data: {
        status: 'running',
        detail: {
          questions: [
            {
              question: 'Which database?',
              header: 'Database',
              options: [{ label: 'Postgres', description: 'Relational' }, { label: 'SQLite' }],
              multiSelect: false,
            },
            { question: 'Which features?', multiSelect: true },
            { question: 'Project name?', options: [], multiSelect: false },
          ],
          answers: null,
        },
      },
    });
  });

  test('答完：按问题的 id 对上，多选的答案用 ", " 连起来，没答的为 null；metadata 不往外送', () => {
    const { chatItem } = translate(
      codexCall('completed', { q_db: ['SQLite'], q_features: ['Auth', 'Search'] }),
    );
    expect(chatItem?.data).toMatchObject({
      detail: { answers: ['SQLite', 'Auth, Search', null] },
    });
    expect(JSON.stringify(chatItem)).not.toContain('q_features');
  });

  test('被拒：答案为 null', () => {
    expect(translate(codexCall('failed')).chatItem?.data).toMatchObject({
      status: 'failed',
      detail: { answers: null },
    });
  });

  test('metadata 里没有问题：照旧落到 tool.text，记一条日志', () => {
    const { chatItem, logs } = translate({ ...codexCall('completed'), metadata: { other: true } });
    expect(chatItem?.kind).toBe('tool.text');
    expect(logs).toHaveLength(1);
  });

  test('投影照引擎浅合并 metadata：后来那次带上的答案合进同一行', () => {
    const projection = new TimelineProjection();
    projection.append({ ...row, seqStart: 1, seqEnd: 1, item: codexCall('running') });
    const merged = projection.append({
      ...row,
      seqStart: 2,
      seqEnd: 2,
      item: { ...codexCall('completed'), metadata: { answers: { q_db: ['Postgres'] } } },
    });
    const chatItem = toChatItem(merged, 'ep', () => undefined);
    expect(chatItem?.data).toMatchObject({
      status: 'completed',
      detail: { answers: ['Postgres', null, null] },
    });
  });
});
