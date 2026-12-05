/**
 * 不稳定点：对话服务对着真实引擎的行为。每个 describe 的名字是 README 关注清单里的一组：
 * 条目流投影（实时合出来的跟拉回来的历史逐条相同）、对话服务的翻译、换提供方的条目、排队的翻译、引擎重启后续订。
 * 走对话服务自己的会话（`EngineSession`）和方法对照表，不经 host 进程；经 host 的整条链路在无头验收里测。
 */
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import type { Agent, ChatItem, Cursor, QueueState } from '@openatelier/sdk';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { EngineSession } from '../src/host/agents/engine-session.ts';
import type { TimelineFeed } from '../src/host/agents/timeline-feed.ts';
import { EngineGateway, MANAGED_LABEL } from '../src/host/client/engine-gateway.ts';
import { startEngine, type EngineSession as RunningEngine } from './support/engine-session.ts';
import {
  createIsolatedEnvironment,
  type IsolatedEnvironment,
} from './support/isolated-environment.ts';
import { waitUntil } from './support/waiting.ts';

let environment: IsolatedEnvironment;
let engine: RunningEngine;
let session: EngineSession;
let workspaceId = '';
const logs: string[] = [];
const ENGINE_NAME = /pa[s]eo/i;

beforeAll(async () => {
  environment = await createIsolatedEnvironment();
  engine = await startEngine(environment);
  session = await EngineSession.start(new EngineGateway(engine.client), {
    log: (text) => logs.push(text),
  });
  workspaceId = (await session.openWorkspace(environment.projectDirectory)).id;
});

afterAll(async () => {
  await session?.close();
  await engine?.runtime.stop();
  await environment?.dispose();
});

function message(text: string) {
  return { messageId: randomUUID(), text };
}

async function createAgent(text: string, provider: 'claude' | 'codex' = 'claude'): Promise<string> {
  const agentId = randomUUID();
  await session.createAgent({ agentId, workspaceId, provider, message: message(text) });
  return agentId;
}

async function waitForAgent(
  agentId: string,
  check: (agent: Agent) => boolean,
  label: string,
): Promise<Agent> {
  return waitUntil(async () => {
    const agent = session.agents.get(agentId);
    return agent !== undefined && check(agent) ? agent : undefined;
  }, label);
}

async function waitForIdle(agentId: string): Promise<Agent> {
  return waitForAgent(agentId, (agent) => agent.status === 'idle', `${agentId} 回到空闲`);
}

/** 订一个对话的条目流，把开场和之后的推送按 id 收成一份「客户端看到的」。 */
async function watchTimeline(agentId: string, cursor?: Cursor) {
  const feed: TimelineFeed = await session.timelines.acquire(agentId);
  const items = new Map<string, ChatItem>();
  const pushes: { item: ChatItem; position: Cursor }[] = [];
  const opening = await feed.subscribe(cursor, {
    push: (item, position) => {
      pushes.push({ item, position });
      items.set(item.id, item);
    },
    reset: () => undefined,
  });
  for (const item of opening.page.items) {
    items.set(item.id, item);
  }
  const sorted = () =>
    [...items.values()].toSorted((a, b) => a.position.seqStart - b.position.seqStart);
  return { opening, pushes, sorted };
}

// 比较时不看 at：实时推送带的是推送那一刻的时间，拉回来的是存下来那一行的时间，引擎两边各记各的
function comparable(items: readonly ChatItem[]) {
  return items.map(({ at: _at, ...rest }) => rest);
}

async function expectLiveEqualsFetched(
  agentId: string,
  live: Awaited<ReturnType<typeof watchTimeline>>,
) {
  await waitForIdle(agentId);
  const fetched = await session.fetchTimeline(agentId, { direction: 'tail', limit: 200 });
  await waitUntil(
    async () => (live.sorted().length === fetched.items.length ? true : undefined),
    '实时那份追上',
  );
  expect(comparable(live.sorted())).toEqual(comparable(fetched.items));
  return fetched.items;
}

describe('条目流投影', () => {
  test('流式回复一段一段来，原地合成一条；实时合出来的跟拉回来的历史逐条相同，id 一样', async () => {
    environment.fakeModel.script({
      whenUserSays: 'MARK_STREAM',
      reply: { kind: 'text', text: 'a longer answer that streams in several pieces' },
    });
    const agentId = await createAgent('please MARK_STREAM');
    const live = await watchTimeline(agentId);
    const items = await expectLiveEqualsFetched(agentId, live);
    expect(items.map((item) => item.kind)).toEqual(['message.user', 'message.assistant']);
    expect(items[1]?.data).toEqual({ text: 'a longer answer that streams in several pieces' });
    const assistantUpdates = live.pushes.filter(({ item }) => item.kind === 'message.assistant');
    expect(assistantUpdates.length).toBeGreaterThan(1);
    expect(new Set(assistantUpdates.map(({ item }) => item.id)).size).toBe(1);
  });

  test('工具调用和权限请求：批准后工具那一行原地变成完成，跟拉回来的历史逐条相同', async () => {
    environment.fakeModel.script({
      whenUserSays: 'MARK_PROJECTION',
      // 写文件的命令才会弹权限请求：只读的 echo 这类 claude 自己就放行了
      reply: {
        kind: 'tool-call',
        command: `echo projected >> ${join(environment.root, 'projected.txt')}`,
      },
    });
    const agentId = await createAgent('please MARK_PROJECTION');
    const live = await watchTimeline(agentId);
    const pending = await waitForAgent(
      agentId,
      (agent) => agent.pendingPermissions.length > 0,
      '权限请求',
    );
    expect(pending.pendingPermissions[0]).toMatchObject({
      kind: 'tool',
      name: 'Bash',
      detail: { type: 'shell' },
    });
    await session.respond(agentId, pending.pendingPermissions[0]?.id ?? '', { behavior: 'allow' });
    const items = await expectLiveEqualsFetched(agentId, live);
    expect(items.map((item) => item.kind)).toEqual([
      'message.user',
      'tool.shell',
      'message.assistant',
    ]);
    expect(items[1]?.data).toMatchObject({ status: 'completed', detail: { type: 'shell' } });
    const toolUpdates = live.pushes.filter(({ item }) => item.kind === 'tool.shell');
    expect(new Set(toolUpdates.map(({ item }) => item.id)).size).toBe(1);
  });
});

describe('对话服务的翻译', () => {
  test('新建对话以 agentId 为幂等键：重放同一个请求拿到同一个对话、不多建；引擎那边带着 oa.managed 标签', async () => {
    const input = {
      agentId: randomUUID(),
      workspaceId,
      provider: 'claude' as const,
      message: message('hello replay'),
    };
    const first = await session.createAgent(input);
    const replayed = await session.createAgent(input);
    expect(replayed.id).toBe(first.id);
    await waitForIdle(input.agentId);
    const fetched = await session.fetchTimeline(input.agentId, { direction: 'tail', limit: 200 });
    expect(fetched.items.filter((item) => item.kind === 'message.user')).toHaveLength(1);
    const raw: unknown = await engine.client.fetchAgent(input.agentId);
    expect(raw).toMatchObject({ agent: { labels: { [MANAGED_LABEL.key]: MANAGED_LABEL.value } } });
  });

  test('回答待处理请求照引擎直接转发：答两次都不报错，请求处理掉以后从对话上消失', async () => {
    environment.fakeModel.script({
      whenUserSays: 'MARK_TWICE',
      reply: { kind: 'tool-call', command: `echo twice >> ${join(environment.root, 'twice.txt')}` },
    });
    const agentId = await createAgent('please MARK_TWICE');
    const pending = await waitForAgent(
      agentId,
      (agent) => agent.pendingPermissions.length > 0,
      '权限请求',
    );
    const requestId = pending.pendingPermissions[0]?.id ?? '';
    await session.respond(agentId, requestId, { behavior: 'allow' });
    await expect(
      session.respond(agentId, requestId, { behavior: 'deny' }),
    ).resolves.toBeUndefined();
    const done = await waitForIdle(agentId);
    expect(done.pendingPermissions).toEqual([]);
  });

  test('协议回复里没有引擎的名字：对话、提供方、条目、目录', async () => {
    const providers = await session.listProviders();
    expect(providers.map((provider) => provider.id).toSorted()).toEqual(['claude', 'codex']);
    const agents = session.agents.filter(() => true);
    const timelines = await Promise.all(
      agents.map((agent) => session.fetchTimeline(agent.id, { direction: 'tail', limit: 200 })),
    );
    const everything = JSON.stringify({
      providers,
      agents,
      timelines,
      workspaces: session.workspaces.filter(() => true),
    });
    expect(everything).not.toMatch(ENGINE_NAME);
  });
});

describe('换提供方的条目', () => {
  test('claude 换到 codex：对话 id、epoch 不变，条目流里多一条换提供方，codex 接着回答', async () => {
    const agentId = await createAgent('hello before switch');
    await waitForIdle(agentId);
    const live = await watchTimeline(agentId);
    const result = await session.switchProvider(agentId, {
      provider: 'codex',
      message: message('continue on codex'),
      shouldQueue: false,
    });
    expect(result).toMatchObject({
      deliveryStatus: 'switched',
      agent: { id: agentId, provider: 'codex' },
    });
    await waitForAgent(
      agentId,
      (agent) => agent.provider === 'codex' && agent.status === 'idle',
      '换到 codex 后空闲',
    );
    const switchItem = await waitUntil(
      async () => live.sorted().find((item) => item.kind === 'providerSwitch'),
      '换提供方的条目',
    );
    expect(switchItem.data).toMatchObject({ fromProvider: 'claude', toProvider: 'codex' });
    expect(switchItem.position.epoch).toBe(live.opening.page.epoch);
    const codexReply = await waitUntil(
      async () =>
        live
          .sorted()
          .find((item) => item.kind === 'message.assistant' && item.provider === 'codex'),
      'codex 的回复',
    );
    expect(codexReply.position.seqStart).toBeGreaterThan(switchItem.position.seqStart);
    const userMessages = live.sorted().filter((item) => item.kind === 'message.user');
    expect(JSON.stringify(userMessages)).not.toMatch(ENGINE_NAME);
  });
});

describe('排队的翻译', () => {
  test('回合停在半路时排队；停止后排队挂起（held），下一条消息时一起发出', async () => {
    const agentId = await createAgent('start queue test');
    await waitForIdle(agentId);
    const feed = await session.queues.acquire(agentId);
    const states: QueueState[] = [];
    feed.subscribe((state) => states.push(state));
    const held = environment.fakeModel.script({
      whenUserSays: 'MARK_QUEUE_HOLD',
      reply: { kind: 'text', text: 'a long answer' },
      isHeld: true,
    });
    await session.send(agentId, message('MARK_QUEUE_HOLD'), 'interrupt');
    await held.taken;
    const queued = await session.send(agentId, message('queued one'), 'queue');
    expect(queued.deliveryStatus).toBe('queued');
    await waitUntil(
      async () => (states.at(-1)?.items.length === 1 ? true : undefined),
      '排队里有一条',
    );
    await session.cancel(agentId);
    held.release();
    const afterCancel = await waitUntil(
      async () => (states.at(-1)?.held === true ? states.at(-1) : undefined),
      '挂起',
    );
    expect(afterCancel.items[0]).toMatchObject({ text: 'queued one', held: true, state: 'queued' });
    await session.send(agentId, message('next message'), 'interrupt');
    await waitUntil(
      async () => (states.at(-1)?.items.length === 0 ? true : undefined),
      '排队发出去了',
    );
  });
});

describe('引擎重启后续订', () => {
  test('带着重启前的游标续订：接得上，只补缺的', async () => {
    const agentId = await createAgent('before restart');
    await waitForIdle(agentId);
    const before = await watchTimeline(agentId);
    const cursor = before.opening.position;
    await session.close();
    await engine.runtime.stop();
    await engine.runtime.start();
    session = await EngineSession.start(new EngineGateway(engine.runtime.client), {
      log: (text) => logs.push(text),
    });
    const after = await watchTimeline(agentId, cursor);
    expect(after.opening.mode).toBe('changes');
    expect(after.opening.page.items).toEqual([]);
    expect(after.opening.position).toEqual(cursor);
  });
});
