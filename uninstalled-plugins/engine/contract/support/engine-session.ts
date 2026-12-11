/** 起一个连好的引擎、建对话、等回合结束：契约测试里每组都要用的几步。 */
import { randomUUID } from 'node:crypto';
import {
  EngineRuntime,
  type EngineClient,
  type EngineRuntimeOptions,
} from '../../src/host/runtime/engine-runtime.ts';
import type { IsolatedEnvironment } from '@openatelier/testkit/node';
import { engineHomeIn } from './engine-home-in.ts';

/** 起好的引擎。 */
export interface EngineSession {
  readonly runtime: EngineRuntime;
  readonly client: EngineClient;
  /** 从 `start()` 到第一次连上并核对完版本的毫秒数。 */
  readonly coldStartMs: number;
}

/** 新对话要的东西。 */
export interface ConversationInput {
  readonly workspaceId: string;
  readonly cwd: string;
  readonly provider: 'claude' | 'codex';
  readonly prompt: string;
  readonly labels?: Readonly<Record<string, string>>;
}

const TURN_TIMEOUT_MS = 120_000;

/** 在临时环境里起引擎。 */
export async function startEngine(
  environment: IsolatedEnvironment,
  options: Partial<EngineRuntimeOptions> = {},
): Promise<EngineSession> {
  const runtime = new EngineRuntime({
    engineHome: engineHomeIn(environment.openatelierHome),
    baseEnvironment: environment.baseEnvironment,
    ...options,
  });
  const startedAt = performance.now();
  await runtime.start();
  return {
    runtime,
    client: runtime.client,
    coldStartMs: Math.round(performance.now() - startedAt),
  };
}

/** 建一个对话（带客户端生成的 agentId 和幂等键），返回 agentId；不等回合结束。 */
export async function createConversation(
  client: EngineClient,
  input: ConversationInput,
): Promise<string> {
  const agentId = randomUUID();
  await client.createAgent({
    agentId,
    provider: input.provider,
    workspaceId: input.workspaceId,
    cwd: input.cwd,
    initialPrompt: input.prompt,
    clientMessageId: randomUUID(),
    idempotencyKey: `create-${agentId}`,
    labels: { ...input.labels },
  });
  return agentId;
}

/** 等这个对话当前的回合结束；结束时出错就抛出来。 */
export async function waitForTurnEnd(client: EngineClient, agentId: string): Promise<void> {
  const result = await client.waitForFinish(agentId, TURN_TIMEOUT_MS);
  if (result.status === 'error') {
    throw new Error(`回合出错：${JSON.stringify(result.final?.lastError ?? null)}`);
  }
}

/** 发一条消息，带一个新的消息 id。 */
export async function sendMessage(
  client: EngineClient,
  agentId: string,
  text: string,
): Promise<void> {
  await client.sendAgentMessage(agentId, text, { messageId: randomUUID() });
}
