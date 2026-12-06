import { describe, expect, test } from 'vitest';
import {
  CHAT_DATA_VERSION,
  chatItemSubject,
  defineChatRenderer,
  defineComposerControl,
  pendingRequestSubject,
  type ChatItem,
} from './index.ts';

const VIEW = { web: { platform: 'web' } } as const;
const BASE = {
  id: 'seq:1',
  provider: 'codex',
  turnId: null,
  at: '2026-12-05T00:00:00.000Z',
  position: { epoch: 'e1', seqStart: 1, seqEnd: 1 },
} as const;

describe('条目和请求交给登记表的样子', () => {
  test('工具调用带原始工具名和 CLI，data 原样交给 schema', () => {
    const item: ChatItem = {
      ...BASE,
      kind: 'tool.shell',
      data: {
        callId: 'c1',
        name: 'exec_command',
        status: 'running',
        error: null,
        detail: { type: 'shell', command: 'ls' },
      },
    };

    expect(chatItemSubject(item)).toEqual({
      kind: 'tool.shell',
      version: CHAT_DATA_VERSION,
      toolName: 'exec_command',
      cli: 'codex',
      data: item.data,
    });
  });

  test('不是工具调用的条目没有工具名', () => {
    const item: ChatItem = { ...BASE, kind: 'message.assistant', data: { text: '好' } };

    expect(chatItemSubject(item).toolName).toBeNull();
  });

  test('请求的种类写成 request.<种类>，data 是整个请求', () => {
    const request = { id: 'p1', provider: 'claude', name: 'Bash', kind: 'tool' } as const;

    expect(pendingRequestSubject(request)).toEqual({
      kind: 'request.tool',
      version: CHAT_DATA_VERSION,
      toolName: 'Bash',
      cli: 'claude',
      data: request,
    });
  });
});

function define(id: string, kind: string, versions: number[]) {
  return () => defineChatRenderer({ id, match: { kind, versions }, view: VIEW });
}

describe('定义渲染器和输入区控件', () => {
  test('没写的 priority、schema、order、when 取默认', () => {
    const renderer = defineChatRenderer({
      id: 'alice.r/edit',
      match: { kind: 'tool.edit', versions: [1] },
      view: VIEW,
    });
    const control = defineComposerControl({ id: 'alice.c/button', slot: 'toolbar', view: VIEW });

    expect(renderer).toMatchObject({ priority: 0, schema: null });
    expect(control).toMatchObject({ order: 0, when: null });
  });

  test('id 写法不对、kind 为空、版本不对时报错', () => {
    expect(define('Edit', 'tool.edit', [1])).toThrow('渲染器的 id「Edit」');
    expect(define('alice.r/edit', '', [1])).toThrow('match.kind 不能为空');
    expect(define('alice.r/edit', 'tool.edit', [])).toThrow('match.versions');
    expect(define('alice.r/edit', 'tool.edit', [0])).toThrow('match.versions');
    expect(define('alice.r/edit', 'tool.edit', [1.5])).toThrow('match.versions');
  });

  test('控件的 id 写法不对、插槽不认识时报错', () => {
    expect(() => defineComposerControl({ id: 'button', slot: 'toolbar', view: VIEW })).toThrow(
      '输入区控件的 id「button」',
    );
    expect(() =>
      // @ts-expect-error 插槽写错了：只有 toolbar、attachments、above-input
      defineComposerControl({ id: 'alice.c/button', slot: 'sidebar', view: VIEW }),
    ).toThrow('插槽 sidebar 不认识');
  });
});
