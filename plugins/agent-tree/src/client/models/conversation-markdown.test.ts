import { agentIdSchema, chatItemSchema, type ChatItem } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import {
  markdownFileNameOf,
  markdownHeaderOf,
  markdownOfPage,
  markdownWordsOf,
} from './conversation-markdown.ts';

const AGENT_ID = agentIdSchema.parse('00000000-0000-4000-8000-000000000001');
let seq = 0;

// 条目的公共部分：位置按调用先后排，别的写死
function item(fields: { readonly kind: string; readonly data: unknown }): ChatItem {
  seq += 1;
  return chatItemSchema.parse({
    id: `seq:${String(seq)}`,
    provider: 'claude',
    turnId: 't1',
    at: '2026-12-09T01:00:00.000Z',
    position: { epoch: 'e1', seqStart: seq, seqEnd: seq },
    ...fields,
  });
}

const said = (text: string) => item({ kind: 'message.user', data: { text, messageId: null } });
const replied = (text: string) => item({ kind: 'message.assistant', data: { text } });

describe('对话写成 Markdown（需求 0160）', () => {
  test('文件头：标题、对话 ID、在项目里的目录、模型；没标题写「新对话」，不带目录的不写目录', () => {
    const words = markdownWordsOf('zh-CN', 'claude');
    const agent = { id: AGENT_ID, title: '修登录', model: 'opus' };
    expect(markdownHeaderOf(agent, '/data/tester/repo', words)).toBe(
      [
        '# 修登录',
        '',
        `- 对话 ID：\`${AGENT_ID}\``,
        '- 目录：`/data/tester/repo`',
        '- 模型：Claude opus',
        '',
      ].join('\n'),
    );
    const untitled = markdownHeaderOf({ ...agent, title: null, model: null }, null, words);
    expect(untitled).toBe(`# 新对话\n\n- 对话 ID：\`${AGENT_ID}\`\n`);
  });

  test('换人时写一个小标题，同一个人接着说的不重复；工具、待办、出错写在 agent 那一段里，思考不写', () => {
    const words = markdownWordsOf('zh-CN', 'claude');
    const items = [
      said('看看登录为什么挂了'),
      item({ kind: 'reasoning', data: { text: '先读代码' } }),
      item({
        kind: 'tool.shell',
        data: {
          callId: 'c1',
          name: 'Bash',
          status: 'completed',
          error: null,
          detail: { type: 'shell', command: 'npm test' },
        },
      }),
      replied('是会话过期没处理。'),
      item({
        kind: 'todo',
        data: {
          items: [
            { text: '补测试', completed: true },
            { text: '改代码', completed: false },
          ],
        },
      }),
      item({ kind: 'error', data: { message: '网络断了' } }),
      said('好'),
    ];
    expect(markdownOfPage(items, words)).toBe(
      [
        '',
        '## 你',
        '',
        '看看登录为什么挂了',
        '',
        '## Claude',
        '',
        '> 用了工具：Bash',
        '',
        '是会话过期没处理。',
        '',
        '- [x] 补测试',
        '- [ ] 改代码',
        '',
        '> 出错：网络断了',
        '',
        '## 你',
        '',
        '好',
        '',
      ].join('\n'),
    );
  });

  test('英文界面按英文写；附了图写几张；压缩、换提供方写一行；不认得的 CLI 叫 CLI；空页什么都不写', () => {
    const words = markdownWordsOf('en', 'someone-else');
    const withImage = item({
      kind: 'message.user',
      data: {
        text: 'look',
        messageId: null,
        images: [
          { id: 'f1', name: 'a.png', mimeType: 'image/png', size: 3, path: '/data/tester/a.png' },
        ],
      },
    });
    const items = [
      withImage,
      item({ kind: 'compaction', data: { status: 'completed' } }),
      item({
        kind: 'providerSwitch',
        data: {
          fromProvider: 'claude',
          toProvider: 'codex',
          fromModel: null,
          toModel: null,
          context: { includedItems: 3, truncated: false, charCount: 10, budgetChars: 100 },
        },
      }),
    ];
    expect(markdownOfPage(items, words)).toBe(
      [
        '',
        '## You',
        '',
        'look\n\n(1 images attached)',
        '',
        '## CLI',
        '',
        '> Context compacted',
        '',
        '> Switched to codex',
        '',
      ].join('\n'),
    );
    expect(markdownOfPage([], words)).toBe('');
  });

  test('文件名：标题去掉路径分隔符、各系统不认的标点和控制字符，开头的点去掉，太长截短；没标题、去完是空的叫「新对话」', () => {
    expect(markdownFileNameOf('修 a/b: "登录"?', '新对话')).toBe('修 a b 登录.md');
    expect(markdownFileNameOf('..隐藏\u0007的', '新对话')).toBe('隐藏 的.md');
    expect(markdownFileNameOf(null, '新对话')).toBe('新对话.md');
    expect(markdownFileNameOf(' / : ', 'Untitled')).toBe('Untitled.md');
    expect(markdownFileNameOf('长'.repeat(200), '新对话')).toBe(`${'长'.repeat(80)}.md`);
  });
});
