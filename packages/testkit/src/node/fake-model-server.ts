/**
 * 脚本化的假模型接口：一个本机 HTTP 进程同时接 Anthropic Messages 和 OpenAI Responses 的流式接口，
 * 让真实的 claude、codex 打它，测试不调真模型。测试按顺序排好每个对话回合怎么回（一段文字、一次执行命令的
 * 工具调用、按名字调一个工具），可以让某个回合停在半路、等测试显式放行；每个请求的请求体都记下来，用来断言模型看到了什么。
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { recordModelRequest, type RecordedModelRequest } from './model-request.ts';
import {
  AnthropicReplyStream,
  ResponsesReplyStream,
  responsesShellCall,
  type ReplyStream,
  type ReplyTarget,
} from './reply-streams.ts';

/**
 * 一个回合怎么回：一段文字；调一次执行命令的工具（claude 的 Bash、codex 的 shell 类工具）；或者按名字带着入参调一个
 * 工具（只有 Anthropic 接口支持，比如让 claude 调 `AskUserQuestion`）。请求给的工具里没有要调的那个时回 500。
 */
export type ScriptedReply =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'tool-call'; readonly command: string }
  | {
      readonly kind: 'tool-use';
      readonly name: string;
      readonly input: Readonly<Record<string, unknown>>;
    };

/** 排进脚本的一个回合。 */
export interface ScriptedTurnInput {
  /** 只交给最后一条用户消息里带这段文字的对话回合；不写就交给下一个对话回合。 */
  readonly whenUserSays?: string;
  readonly reply: ScriptedReply;
  /** 文字回复发出第一段后停住，直到测试调 `release()`；用来造「正在跑的回合」，不靠计时。 */
  readonly isHeld?: boolean;
}

/** 排进去的回合的把手。 */
export interface ScriptedTurn {
  /** 有请求领走这一回合时兑现，带着那个请求。 */
  readonly taken: Promise<RecordedModelRequest>;
  /** 放行停住的回合；没停住、已经放行过都什么也不做。 */
  release(): void;
}

/** 假模型接口的选项。 */
export interface FakeModelServerOptions {
  /** 文字回复分几段发，默认 3。 */
  readonly chunkCount?: number;
  /** 段与段之间隔多少毫秒，默认 20。 */
  readonly chunkIntervalMs?: number;
  /** 没排脚本的请求回什么文字，默认 `ok`。 */
  readonly defaultReply?: (request: RecordedModelRequest) => string;
}

/** 跑起来的假模型接口。 */
export interface FakeModelServer {
  /** 接口地址，形如 `http://127.0.0.1:<端口>`，不带路径。 */
  readonly url: string;
  /** 收到的全部请求，按到达顺序。 */
  readonly requests: readonly RecordedModelRequest[];
  /** 排一个回合；按排的顺序领。 */
  script(turn: ScriptedTurnInput): ScriptedTurn;
  /** 请求体里含这段文字的请求。 */
  requestsMentioning(text: string): RecordedModelRequest[];
  /** 放行所有停住的回合，断开所有连接，关掉端口。 */
  close(): Promise<void>;
}

interface PendingTurn {
  readonly input: ScriptedTurnInput;
  readonly taken: PromiseWithResolvers<RecordedModelRequest>;
  readonly released: PromiseWithResolvers<void>;
}

interface ReplyPlan {
  readonly reply: ScriptedReply;
  readonly isHeld: boolean;
  readonly released: Promise<void>;
}

const DEFAULT_CHUNK_COUNT = 3;
const DEFAULT_CHUNK_INTERVAL_MS = 20;
const DEFAULT_REPLY_TEXT = 'ok';
const LOOPBACK = '127.0.0.1';
const NOT_FOUND = 404;
const SERVER_ERROR = 500;
const OK = 200;
const FAKE_MODEL_ID = 'fake-model';
const COUNTED_INPUT_TOKENS = 1;

/** 把一段文字切成最多 count 段，每段至少一个字。 */
export function splitIntoChunks(text: string, count: number): string[] {
  const characters = Array.from(text);
  const chunkCount = Math.max(1, Math.min(count, characters.length));
  const size = Math.ceil(characters.length / chunkCount);
  const chunks: string[] = [];
  for (let start = 0; start < characters.length; start += size) {
    chunks.push(characters.slice(start, start + size).join(''));
  }
  return chunks.length > 0 ? chunks : [''];
}

// 造不出回复要在发响应头之前就知道，才能回 500 而不是半截断掉的流
function assertReplyPossible(reply: ScriptedReply, request: RecordedModelRequest): void {
  if (reply.kind === 'tool-call' && request.api === 'openai-responses') {
    responsesShellCall(request.toolNames, reply.command);
  }
  if (reply.kind !== 'tool-use') {
    return;
  }
  if (request.api !== 'anthropic-messages') {
    throw new Error(`按名字调工具的回合只支持 Anthropic 接口，这次是 ${request.api}`);
  }
  if (!request.toolNames.includes(reply.name)) {
    const offered = request.toolNames.length > 0 ? request.toolNames.join('、') : '（无）';
    throw new Error(`请求里没有工具 ${reply.name}，给的是：${offered}`);
  }
}

/** 一个请求是不是对话回合：流式、最后一条是用户说的话（不是工具结果）。 */
export function isConversationTurn(request: RecordedModelRequest): boolean {
  const isTurnApi = request.api === 'anthropic-messages' || request.api === 'openai-responses';
  return isTurnApi && request.isStreaming && request.lastUserText.length > 0;
}

function readBody(request: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    request.on('error', reject);
  });
}

function sendJson(response: ServerResponse, status: number, payload: object): void {
  response.writeHead(status, { 'content-type': 'application/json' });
  response.end(JSON.stringify(payload));
}

function modelOf(request: RecordedModelRequest): string {
  const body = request.body;
  const hasModel = typeof body === 'object' && body !== null && 'model' in body;
  return hasModel && typeof body.model === 'string' ? body.model : FAKE_MODEL_ID;
}

class ScriptedModelServer implements FakeModelServer {
  readonly requests: RecordedModelRequest[] = [];
  readonly #pending: PendingTurn[] = [];
  readonly #allTurns: PendingTurn[] = [];
  readonly #options: Required<FakeModelServerOptions>;
  readonly #server: Server;
  #url = '';

  constructor(options: FakeModelServerOptions) {
    this.#options = {
      chunkCount: options.chunkCount ?? DEFAULT_CHUNK_COUNT,
      chunkIntervalMs: options.chunkIntervalMs ?? DEFAULT_CHUNK_INTERVAL_MS,
      defaultReply: options.defaultReply ?? (() => DEFAULT_REPLY_TEXT),
    };
    this.#server = createServer((request, response) => {
      void this.#handle(request, response).catch((error: unknown) => {
        // 脚本出错（比如要调工具但请求里没有工具）要让测试看见：回 500，错误文字写进响应
        if (!response.headersSent) {
          sendJson(response, SERVER_ERROR, { error: { message: String(error) } });
          return;
        }
        response.destroy(error instanceof Error ? error : new Error(String(error)));
      });
    });
  }

  get url(): string {
    return this.#url;
  }

  async listen(): Promise<void> {
    await new Promise<void>((resolve) => this.#server.listen(0, LOOPBACK, resolve));
    const address: AddressInfo | string | null = this.#server.address();
    if (address === null || typeof address === 'string') {
      throw new Error('假模型接口没拿到 TCP 端口');
    }
    this.#url = `http://${LOOPBACK}:${address.port}`;
  }

  script(input: ScriptedTurnInput): ScriptedTurn {
    const turn: PendingTurn = {
      input,
      taken: Promise.withResolvers<RecordedModelRequest>(),
      released: Promise.withResolvers<void>(),
    };
    this.#pending.push(turn);
    this.#allTurns.push(turn);
    return { taken: turn.taken.promise, release: () => turn.released.resolve() };
  }

  requestsMentioning(text: string): RecordedModelRequest[] {
    return this.requests.filter((request) => request.bodyText.includes(text));
  }

  async close(): Promise<void> {
    for (const turn of this.#allTurns) {
      turn.released.resolve();
    }
    this.#server.closeAllConnections();
    await new Promise<void>((resolve, reject) => {
      this.#server.close((error) => (error === undefined ? resolve() : reject(error)));
    });
  }

  async #handle(incoming: IncomingMessage, response: ServerResponse): Promise<void> {
    const request = recordModelRequest({
      index: this.requests.length,
      method: incoming.method ?? 'GET',
      path: incoming.url ?? '/',
      bodyText: await readBody(incoming),
    });
    this.requests.push(request);
    switch (request.api) {
      case 'anthropic-count-tokens':
        sendJson(response, OK, { input_tokens: COUNTED_INPUT_TOKENS });
        return;
      case 'model-list':
        sendJson(response, OK, { object: 'list', data: [{ id: FAKE_MODEL_ID, object: 'model' }] });
        return;
      case 'anthropic-messages':
      case 'openai-responses':
        await this.#reply(request, response);
        return;
      case 'other':
        sendJson(response, NOT_FOUND, { error: { message: `假模型接口不认 ${request.path}` } });
        return;
    }
  }

  async #reply(request: RecordedModelRequest, response: ServerResponse): Promise<void> {
    const plan = this.#planFor(request);
    if (!request.isStreaming) {
      const text = plan.reply.kind === 'text' ? plan.reply.text : DEFAULT_REPLY_TEXT;
      sendJson(response, OK, {
        id: `msg_fake_${request.index}`,
        type: 'message',
        role: 'assistant',
        model: modelOf(request),
        content: [{ type: 'text', text }],
        stop_reason: 'end_turn',
        stop_sequence: null,
        usage: { input_tokens: COUNTED_INPUT_TOKENS, output_tokens: COUNTED_INPUT_TOKENS },
      });
      return;
    }
    assertReplyPossible(plan.reply, request);
    response.writeHead(OK, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
    const target: ReplyTarget = {
      write: (chunk) => {
        if (!response.writableEnded && !response.destroyed) {
          response.write(chunk);
        }
      },
      requestIndex: request.index,
      model: modelOf(request),
      toolNames: request.toolNames,
    };
    const stream =
      request.api === 'anthropic-messages'
        ? new AnthropicReplyStream(target)
        : new ResponsesReplyStream(target);
    await this.#play(stream, plan, response);
    response.end();
  }

  #planFor(request: RecordedModelRequest): ReplyPlan {
    const index = this.#pending.findIndex((turn) => this.#accepts(turn, request));
    const turn = index === -1 ? undefined : this.#pending.splice(index, 1)[0];
    if (turn === undefined) {
      const text = this.#options.defaultReply(request);
      return { reply: { kind: 'text', text }, isHeld: false, released: Promise.resolve() };
    }
    turn.taken.resolve(request);
    return {
      reply: turn.input.reply,
      isHeld: turn.input.isHeld === true,
      released: turn.released.promise,
    };
  }

  #accepts(turn: PendingTurn, request: RecordedModelRequest): boolean {
    if (!isConversationTurn(request)) {
      return false;
    }
    const marker = turn.input.whenUserSays;
    return marker === undefined || request.lastUserText.includes(marker);
  }

  async #play(stream: ReplyStream, plan: ReplyPlan, response: ServerResponse): Promise<void> {
    stream.begin();
    if (plan.reply.kind === 'tool-call') {
      stream.toolCall(plan.reply.command);
      stream.end();
      return;
    }
    if (plan.reply.kind === 'tool-use') {
      stream.toolUse(plan.reply.name, plan.reply.input);
      stream.end();
      return;
    }
    const chunks = splitIntoChunks(plan.reply.text, this.#options.chunkCount);
    const closed = new Promise<void>((resolve) => response.once('close', resolve));
    for (const [index, chunk] of chunks.entries()) {
      if (index > 0) {
        await sleep(this.#options.chunkIntervalMs);
      }
      stream.text(chunk);
      // 停住的回合在第一段之后等放行；对方先断开（比如回合被停止）就不再等
      if (index === 0 && plan.isHeld) {
        await Promise.race([plan.released, closed]);
      }
    }
    stream.end();
  }
}

/** 起一个假模型接口，监听本机回环地址上的随机端口。 */
export async function startFakeModelServer(
  options: FakeModelServerOptions = {},
): Promise<FakeModelServer> {
  const server = new ScriptedModelServer(options);
  await server.listen();
  return server;
}
