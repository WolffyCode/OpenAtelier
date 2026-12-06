/**
 * 两种线上格式的流式回复（Server-Sent Events）：Anthropic Messages、OpenAI Responses。
 * 写法照两家公开文档里的事件顺序，只发 CLI 解析回复必需的那几种事件。
 */

/** 一次流式回复：先开头，再发若干段文字或一次工具调用，最后收尾。 */
export interface ReplyStream {
  begin(): void;
  text(delta: string): void;
  /** 调一次执行命令的工具。 */
  toolCall(command: string): void;
  /** 按名字带着入参调一个工具。 */
  toolUse(name: string, input: Readonly<Record<string, unknown>>): void;
  end(): void;
}

/** 往响应里写一段原始文字。 */
type WriteChunk = (chunk: string) => void;

/** 造一次回复要知道的：往哪写、第几个请求（用来起不重复的 id）、模型名、请求给了哪些工具。 */
export interface ReplyTarget {
  readonly write: WriteChunk;
  readonly requestIndex: number;
  readonly model: string;
  readonly toolNames: readonly string[];
}

const CLAUDE_SHELL_TOOL = 'Bash';
const TOOL_CALL_DESCRIPTION = 'scripted tool call';
const FAKE_USAGE_TOKENS = 1;

function sseEvent(write: WriteChunk, name: string, payload: object): void {
  write(`event: ${name}\ndata: ${JSON.stringify(payload)}\n\n`);
}

/** Anthropic Messages 的流：文字是一个 text 块，工具调用是一个 tool_use 块。 */
export class AnthropicReplyStream implements ReplyStream {
  readonly #target: ReplyTarget;
  #blockIndex = 0;
  #isTextBlockOpen = false;
  #stopReason = 'end_turn';

  constructor(target: ReplyTarget) {
    this.#target = target;
  }

  begin(): void {
    this.#send('message_start', {
      message: {
        id: `msg_fake_${this.#target.requestIndex}`,
        type: 'message',
        role: 'assistant',
        model: this.#target.model,
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: { input_tokens: FAKE_USAGE_TOKENS, output_tokens: FAKE_USAGE_TOKENS },
      },
    });
  }

  text(delta: string): void {
    if (!this.#isTextBlockOpen) {
      this.#send('content_block_start', {
        index: this.#blockIndex,
        content_block: { type: 'text', text: '' },
      });
      this.#isTextBlockOpen = true;
    }
    this.#send('content_block_delta', {
      index: this.#blockIndex,
      delta: { type: 'text_delta', text: delta },
    });
  }

  toolCall(command: string): void {
    this.toolUse(CLAUDE_SHELL_TOOL, { command, description: TOOL_CALL_DESCRIPTION });
  }

  toolUse(name: string, input: Readonly<Record<string, unknown>>): void {
    this.#closeTextBlock();
    this.#stopReason = 'tool_use';
    const toolUse = {
      type: 'tool_use',
      id: `toolu_fake_${this.#target.requestIndex}`,
      name,
      input: {},
    };
    this.#send('content_block_start', { index: this.#blockIndex, content_block: toolUse });
    this.#send('content_block_delta', {
      index: this.#blockIndex,
      delta: { type: 'input_json_delta', partial_json: JSON.stringify(input) },
    });
    this.#send('content_block_stop', { index: this.#blockIndex });
    this.#blockIndex += 1;
  }

  end(): void {
    this.#closeTextBlock();
    this.#send('message_delta', {
      delta: { stop_reason: this.#stopReason, stop_sequence: null },
      usage: { output_tokens: FAKE_USAGE_TOKENS },
    });
    this.#send('message_stop', {});
  }

  #closeTextBlock(): void {
    if (!this.#isTextBlockOpen) {
      return;
    }
    this.#send('content_block_stop', { index: this.#blockIndex });
    this.#blockIndex += 1;
    this.#isTextBlockOpen = false;
  }

  // Anthropic 的每个事件在 data 里再带一遍自己的 type
  #send(type: string, payload: object): void {
    sseEvent(this.#target.write, type, { type, ...payload });
  }
}

interface ResponsesToolCall {
  readonly name: string;
  readonly arguments: string;
}

// codex 不同版本、不同模型给的执行命令工具不一样，参数形状也不一样；按请求里实际给的那个造
const RESPONSES_SHELL_TOOLS: Readonly<Record<string, (command: string) => object>> = {
  shell_command: (command) => ({ command }),
  exec_command: (command) => ({ cmd: command }),
  shell: (command) => ({ command: ['bash', '-lc', command] }),
};

/** 从请求给的工具里挑一个能执行命令的，造出调用它的参数；一个都没有就抛错。 */
export function responsesShellCall(
  toolNames: readonly string[],
  command: string,
): ResponsesToolCall {
  for (const [name, buildArguments] of Object.entries(RESPONSES_SHELL_TOOLS)) {
    if (toolNames.includes(name)) {
      return { name, arguments: JSON.stringify(buildArguments(command)) };
    }
  }
  const offered = toolNames.length > 0 ? toolNames.join('、') : '（无）';
  throw new Error(`请求里没有能执行命令的工具，给的是：${offered}`);
}

/** OpenAI Responses 的流：文字是一个 message 输出项，工具调用是一个 function_call 输出项。 */
export class ResponsesReplyStream implements ReplyStream {
  readonly #target: ReplyTarget;
  #outputIndex = 0;
  #text = '';
  #isMessageOpen = false;

  constructor(target: ReplyTarget) {
    this.#target = target;
  }

  get #responseId(): string {
    return `resp_fake_${this.#target.requestIndex}`;
  }

  get #messageId(): string {
    return `msg_fake_${this.#target.requestIndex}`;
  }

  begin(): void {
    this.#send('response.created', {
      response: { id: this.#responseId, status: 'in_progress', model: this.#target.model },
    });
  }

  text(delta: string): void {
    if (!this.#isMessageOpen) {
      this.#send('response.output_item.added', {
        output_index: this.#outputIndex,
        item: { type: 'message', role: 'assistant', id: this.#messageId, content: [] },
      });
      this.#isMessageOpen = true;
    }
    this.#text += delta;
    this.#send('response.output_text.delta', {
      item_id: this.#messageId,
      output_index: this.#outputIndex,
      content_index: 0,
      delta,
    });
  }

  toolCall(command: string): void {
    this.#closeMessage();
    const call = responsesShellCall(this.#target.toolNames, command);
    const item = {
      type: 'function_call',
      id: `fc_fake_${this.#target.requestIndex}`,
      call_id: `call_fake_${this.#target.requestIndex}`,
      name: call.name,
      arguments: call.arguments,
    };
    this.#send('response.output_item.added', {
      output_index: this.#outputIndex,
      item: { ...item, arguments: '' },
    });
    this.#send('response.output_item.done', { output_index: this.#outputIndex, item });
    this.#outputIndex += 1;
  }

  toolUse(name: string): void {
    throw new Error(`OpenAI Responses 的回复不支持按名字调工具：${name}`);
  }

  end(): void {
    this.#closeMessage();
    this.#send('response.completed', {
      response: {
        id: this.#responseId,
        status: 'completed',
        model: this.#target.model,
        usage: {
          input_tokens: FAKE_USAGE_TOKENS,
          input_tokens_details: null,
          output_tokens: FAKE_USAGE_TOKENS,
          output_tokens_details: null,
          total_tokens: FAKE_USAGE_TOKENS + FAKE_USAGE_TOKENS,
        },
      },
    });
  }

  #closeMessage(): void {
    if (!this.#isMessageOpen) {
      return;
    }
    const content = [{ type: 'output_text', text: this.#text, annotations: [] }];
    this.#send('response.output_item.done', {
      output_index: this.#outputIndex,
      item: { type: 'message', role: 'assistant', id: this.#messageId, content },
    });
    this.#outputIndex += 1;
    this.#isMessageOpen = false;
  }

  #send(type: string, payload: object): void {
    sseEvent(this.#target.write, type, { type, ...payload });
  }
}
