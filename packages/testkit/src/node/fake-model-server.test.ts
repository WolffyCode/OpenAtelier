import { afterEach, describe, expect, test } from 'vitest';
import {
  splitIntoChunks,
  startFakeModelServer,
  type FakeModelServer,
} from './fake-model-server.ts';

let server: FakeModelServer | undefined;

afterEach(async () => {
  await server?.close();
  server = undefined;
});

interface SseEvent {
  readonly name: string;
  readonly data: Record<string, unknown>;
}

function parseSse(text: string): SseEvent[] {
  return text
    .split('\n\n')
    .filter((block) => block.trim().length > 0)
    .map((block) => {
      const name = /^event: (.*)$/m.exec(block)?.[1] ?? '';
      const data: Record<string, unknown> = JSON.parse(/^data: (.*)$/m.exec(block)?.[1] ?? '{}');
      return { name, data };
    });
}

function anthropicTurn(userText: string): object {
  return {
    model: 'claude-test',
    stream: true,
    tools: [{ name: 'Bash' }],
    messages: [
      { role: 'user', content: [{ type: 'text', text: userText }] },
      { role: 'system', content: [{ type: 'text', text: 'environment' }] },
    ],
  };
}

function responsesTurn(userText: string, toolNames: readonly string[]): object {
  return {
    model: 'codex-test',
    stream: true,
    tools: toolNames.map((name) => ({ type: 'function', name })),
    input: [{ type: 'message', role: 'user', content: [{ type: 'input_text', text: userText }] }],
  };
}

async function post(path: string, body: object): Promise<Response> {
  if (server === undefined) {
    throw new Error('先起假接口');
  }
  return fetch(`${server.url}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': 'secret-key-value' },
    body: JSON.stringify(body),
  });
}

function textDeltas(events: readonly SseEvent[]): string[] {
  return events.flatMap((event) => {
    const delta = event.data.delta;
    if (typeof delta === 'string') {
      return [delta];
    }
    const text =
      typeof delta === 'object' && delta !== null && 'text' in delta ? delta.text : undefined;
    return typeof text === 'string' ? [text] : [];
  });
}

describe('Anthropic Messages', () => {
  test('排好的文字回复按段流式发出，请求按接口记下来、不记请求头', async () => {
    server = await startFakeModelServer({ chunkCount: 3, chunkIntervalMs: 1 });
    const turn = server.script({ reply: { kind: 'text', text: 'abcdefghi' } });
    const response = await post('/v1/messages?beta=true', anthropicTurn('hello MARK_ONE'));
    const events = parseSse(await response.text());

    expect(textDeltas(events)).toEqual(['abc', 'def', 'ghi']);
    expect(events.at(0)?.name).toBe('message_start');
    expect(events.at(-1)?.name).toBe('message_stop');
    const taken = await turn.taken;
    expect(taken.api).toBe('anthropic-messages');
    expect(taken.lastUserText).toBe('hello MARK_ONE');
    expect(JSON.stringify(server.requests)).not.toContain('secret-key-value');
    expect(server.requestsMentioning('MARK_ONE')).toHaveLength(1);
  });

  test('排好的工具调用发出一次 Bash，停在 tool_use；工具结果回来的续写不算新回合，回默认的文字', async () => {
    server = await startFakeModelServer({ chunkIntervalMs: 1 });
    server.script({ reply: { kind: 'tool-call', command: 'touch /tmp/x' } });
    server.script({ whenUserSays: 'LATER', reply: { kind: 'text', text: 'later' } });
    const toolEvents = parseSse(await (await post('/v1/messages', anthropicTurn('run it'))).text());
    const toolUse = toolEvents.find((event) => event.name === 'content_block_start')?.data;
    const stop = toolEvents.find((event) => event.name === 'message_delta')?.data;

    expect(JSON.stringify(toolUse)).toContain('"name":"Bash"');
    expect(JSON.stringify(toolEvents)).toContain('touch /tmp/x');
    expect(JSON.stringify(stop)).toContain('"stop_reason":"tool_use"');

    const continuation = {
      model: 'claude-test',
      stream: true,
      messages: [
        { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't', content: 'done' }] },
      ],
    };
    const followUp = parseSse(await (await post('/v1/messages', continuation)).text());
    expect(textDeltas(followUp).join('')).toBe('ok');
    expect(server.requests.at(-1)?.lastUserText).toBe('');
  });

  test('按名字调工具：发一个带着指定入参的 tool_use 块，停在 tool_use', async () => {
    server = await startFakeModelServer();
    const input = { questions: [{ question: 'Which?', header: 'Pick', options: [] }] };
    server.script({ reply: { kind: 'tool-use', name: 'AskUserQuestion', input } });
    const body = {
      ...anthropicTurn('ask me'),
      tools: [{ name: 'Bash' }, { name: 'AskUserQuestion' }],
    };
    const events = parseSse(await (await post('/v1/messages', body)).text());
    const start = events.find((event) => event.name === 'content_block_start')?.data;
    const delta = events.find((event) => event.name === 'content_block_delta')?.data;
    const stop = events.find((event) => event.name === 'message_delta')?.data;

    expect(start).toMatchObject({ content_block: { type: 'tool_use', name: 'AskUserQuestion' } });
    expect(delta).toMatchObject({ delta: { partial_json: JSON.stringify(input) } });
    expect(stop).toMatchObject({ delta: { stop_reason: 'tool_use' } });
  });

  test('按名字调工具但请求里没有这个工具时回 500，写明给了哪些工具', async () => {
    server = await startFakeModelServer();
    server.script({ reply: { kind: 'tool-use', name: 'AskUserQuestion', input: {} } });
    const response = await post('/v1/messages', anthropicTurn('ask me'));

    expect(response.status).toBe(500);
    expect(await response.text()).toContain('Bash');
  });

  test('只交给带指定文字的回合：别的回合拿默认回复，带那段文字的才领走', async () => {
    server = await startFakeModelServer({ chunkIntervalMs: 1, defaultReply: () => 'fallback' });
    const turn = server.script({ whenUserSays: 'MARK_B', reply: { kind: 'text', text: 'for b' } });
    const first = parseSse(await (await post('/v1/messages', anthropicTurn('MARK_A'))).text());
    const second = parseSse(await (await post('/v1/messages', anthropicTurn('x MARK_B'))).text());

    expect(textDeltas(first).join('')).toBe('fallback');
    expect(textDeltas(second).join('')).toBe('for b');
    expect((await turn.taken).index).toBe(1);
  });

  test('停住的回合发完第一段就等着，测试放行后才发完', async () => {
    server = await startFakeModelServer({ chunkCount: 2, chunkIntervalMs: 1 });
    const turn = server.script({ reply: { kind: 'text', text: 'abcd' }, isHeld: true });
    const response = await post('/v1/messages', anthropicTurn('go'));
    const reader = response.body?.getReader();
    if (reader === undefined) {
      throw new Error('没有响应体');
    }
    await turn.taken;
    let received = '';
    while (!received.includes('"text":"ab"')) {
      const chunk = await reader.read();
      received += new TextDecoder().decode(chunk.value);
    }
    expect(received).not.toContain('message_stop');

    turn.release();
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
      received += new TextDecoder().decode(chunk.value);
    }
    expect(received).toContain('"text":"cd"');
    expect(received).toContain('message_stop');
  });

  test('停住的回合被客户端断开后不再等，关接口不会卡住', async () => {
    server = await startFakeModelServer({ chunkIntervalMs: 1 });
    const turn = server.script({ reply: { kind: 'text', text: 'abcdef' }, isHeld: true });
    const controller = new AbortController();
    const response = await fetch(`${server.url}/v1/messages`, {
      method: 'POST',
      body: JSON.stringify(anthropicTurn('go')),
      signal: controller.signal,
    });
    await turn.taken;
    controller.abort();
    await expect(response.text()).rejects.toThrow(/abort/i);
    await server.close();
    server = undefined;
  });

  test('非流式请求回整条消息；count_tokens、模型列表各有固定回答；不认的路径回 404', async () => {
    server = await startFakeModelServer();
    const plain = await post('/v1/messages', {
      model: 'm',
      messages: [{ role: 'user', content: 'hi' }],
    });
    const counted = await post('/v1/messages/count_tokens', { messages: [] });
    const models = await fetch(`${server.url}/v1/models`);
    const unknown = await fetch(`${server.url}/elsewhere`);

    expect(await plain.json()).toMatchObject({
      type: 'message',
      content: [{ type: 'text', text: 'ok' }],
    });
    expect(await counted.json()).toEqual({ input_tokens: 1 });
    expect(await models.json()).toMatchObject({ data: [{ id: 'fake-model' }] });
    expect(unknown.status).toBe(404);
    expect(server.requests.map((request) => request.api)).toEqual([
      'anthropic-messages',
      'anthropic-count-tokens',
      'model-list',
      'other',
    ]);
  });
});

function doneItem(events: readonly SseEvent[]): unknown {
  return events.find((event) => event.name === 'response.output_item.done')?.data.item;
}

describe('OpenAI Responses', () => {
  test('文字回复是一个 message 输出项，按段发 output_text.delta，最后 response.completed', async () => {
    server = await startFakeModelServer({ chunkCount: 2, chunkIntervalMs: 1 });
    const events = parseSse(await (await post('/v1/responses', responsesTurn('hi', []))).text());

    expect(textDeltas(events)).toEqual(['o', 'k']);
    expect(events.map((event) => event.name)).toEqual([
      'response.created',
      'response.output_item.added',
      'response.output_text.delta',
      'response.output_text.delta',
      'response.output_item.done',
      'response.completed',
    ]);
    expect(server.requests[0]?.api).toBe('openai-responses');
  });

  test('工具调用按请求里给的 shell 类工具造参数', async () => {
    server = await startFakeModelServer();
    server.script({ reply: { kind: 'tool-call', command: 'echo hi' } });
    server.script({ reply: { kind: 'tool-call', command: 'echo hi' } });
    const shell = parseSse(
      await (await post('/v1/responses', responsesTurn('a', ['shell']))).text(),
    );
    const exec = parseSse(
      await (await post('/v1/responses', responsesTurn('b', ['exec_command']))).text(),
    );

    expect(doneItem(shell)).toMatchObject({
      type: 'function_call',
      name: 'shell',
      arguments: JSON.stringify({ command: ['bash', '-lc', 'echo hi'] }),
    });
    expect(doneItem(exec)).toMatchObject({ name: 'exec_command', arguments: '{"cmd":"echo hi"}' });
  });

  test('要调工具但请求里没有 shell 类工具时回 500，写明给了哪些工具', async () => {
    server = await startFakeModelServer();
    server.script({ reply: { kind: 'tool-call', command: 'echo hi' } });
    const response = await post('/v1/responses', responsesTurn('a', ['web_search']));

    expect(response.status).toBe(500);
    expect(await response.text()).toContain('web_search');
  });

  test('按名字调工具的回合不支持这个接口，回 500', async () => {
    server = await startFakeModelServer();
    server.script({ reply: { kind: 'tool-use', name: 'request_user_input', input: {} } });
    const response = await post('/v1/responses', responsesTurn('a', ['request_user_input']));

    expect(response.status).toBe(500);
    expect(await response.text()).toContain('Anthropic');
  });

  test('最后一项是工具输出时不算对话回合', async () => {
    server = await startFakeModelServer();
    const turn = server.script({ reply: { kind: 'text', text: 'scripted' } });
    await post('/v1/responses', {
      stream: true,
      input: [{ type: 'function_call_output', call_id: 'c', output: 'done' }],
    });

    expect(server.requests[0]?.lastUserText).toBe('');
    await post('/v1/responses', responsesTurn('now', []));
    expect((await turn.taken).index).toBe(1);
  });
});

describe('splitIntoChunks', () => {
  test('按段数均分，文字比段数短时每个字一段，空文字是一段空串', () => {
    expect(splitIntoChunks('abcdefg', 3)).toEqual(['abc', 'def', 'g']);
    expect(splitIntoChunks('ab', 5)).toEqual(['a', 'b']);
    expect(splitIntoChunks('', 3)).toEqual(['']);
  });
});
