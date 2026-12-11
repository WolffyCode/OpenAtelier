/**
 * 不稳定点：对话服务对着真实引擎的行为。每个 describe 的名字是 README 关注清单里的一组：
 * 条目流投影（实时合出来的跟拉回来的历史逐条相同）、对话服务的翻译、换提供方的条目、排队的翻译、
 * 回合统计、后台任务、撤回、子 agent、分叉、附件、改名和恢复归档、改设置、清除未读、重开对话、
 * 排队的撤回和提前、提问条目、列命令、找目录里的文件、私有目录、引擎重启后续订。
 * 走对话服务自己的会话（`EngineSession`）和方法对照表，不经 host 进程；经 host 的整条链路在无头验收里测。
 */
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, readdir, realpath, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  PRIVATE_WORKSPACES_DIRECTORY,
  RemoteError,
  type Agent,
  type BackgroundWorkState,
  type ChatItem,
  type Subagent,
  type SubagentEvent,
  type Cursor,
  type QueueState,
} from '@openatelier/sdk';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { EngineSession } from '../src/host/agents/engine-session.ts';
import { engineUploadsOf } from '../src/host/config/engine-home.ts';
import type { TimelineFeed } from '../src/host/agents/timeline-feed.ts';
import { EngineGateway, MANAGED_LABEL } from '../src/host/client/engine-gateway.ts';
import { engineHomeIn } from './support/engine-home-in.ts';
import { startEngine, type EngineSession as RunningEngine } from './support/engine-session.ts';
import { cliProcesses } from './support/processes.ts';
import {
  createIsolatedEnvironment,
  waitUntil,
  type IsolatedEnvironment,
} from '@openatelier/testkit/node';
import { UNREAD_MARKS_FILE, UnreadMarks } from '../src/host/agents/unread-marks.ts';

// 合并钩子里 Git 会给子进程带上真实仓库的位置（GIT_DIR 这几个），它们比 cwd 优先：在临时目录里起 git 前拿掉，
// 不然 git init、提交落进真实仓库。插件不能依赖 scripts/，这里照 scripts/lib/git-environment.ts 写一份
const GIT_LOCATION_VARIABLES = ['GIT_DIR', 'GIT_INDEX_FILE', 'GIT_WORK_TREE'];

function environmentOutsideHook(): NodeJS.ProcessEnv {
  const environment = { ...process.env };
  GIT_LOCATION_VARIABLES.forEach((name) => Reflect.deleteProperty(environment, name));
  return environment;
}

let environment: IsolatedEnvironment;
let engine: RunningEngine;
let session: EngineSession;
let workspaceId = '';
const logs: string[] = [];
const ENGINE_NAME = /pa[s]eo/i;
const LIVE_CATCH_UP = { timeout: 30_000, interval: 100 };
// 引擎把回合失败记成回复时文字的开头
const SYSTEM_ERROR = '[System Error] ';

async function sessionOptions() {
  const engineHome = engineHomeIn(environment.openatelierHome);
  return {
    log: (text: string) => logs.push(text),
    privateRoot: join(environment.openatelierHome, PRIVATE_WORKSPACES_DIRECTORY),
    uploadsRoot: engineUploadsOf(engineHome),
    unreadMarks: await UnreadMarks.load(join(engineHome, UNREAD_MARKS_FILE), (text) =>
      logs.push(text),
    ),
  };
}

beforeAll(async () => {
  environment = await createIsolatedEnvironment();
  engine = await startEngine(environment);
  session = await EngineSession.start(new EngineGateway(engine.client), await sessionOptions());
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
    refresh: (item) => items.set(item.id, item),
    retire: (fromSeq) => {
      for (const item of items.values()) {
        if (item.position.seqStart >= fromSeq) {
          items.delete(item.id);
        }
      }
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

// 回合统计是回到空闲以后才挂到尾巴那一条上的，实时那份和历史谁先带上不一定：重试到两边一样，超时就报最后一次的差别
async function expectLiveEqualsFetched(
  agentId: string,
  live: Awaited<ReturnType<typeof watchTimeline>>,
) {
  await waitForIdle(agentId);
  return vi.waitFor(async () => {
    const fetched = await session.fetchTimeline(agentId, { direction: 'tail', limit: 200 });
    expect(comparable(live.sorted())).toEqual(comparable(fetched.items));
    return fetched.items;
  }, LIVE_CATCH_UP);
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

  test('跑过一轮的对话带着 CLI 自己的会话编号，恢复命令按提供方的模板拼（需求 0161）', async () => {
    const agentId = await createAgent('hello cli session');
    await waitForIdle(agentId);
    const agent = await session.getAgent(agentId);
    const sessionId = agent.cliSession?.id ?? '';
    expect(sessionId).not.toBe('');
    expect(agent.cliSession?.resumeCommand).toBe(`claude --resume ${sessionId}`);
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

async function expectCode(promise: Promise<unknown>, code: string) {
  await expect(promise).rejects.toBeInstanceOf(RemoteError);
  await expect(promise).rejects.toMatchObject({ code });
}

/** 停住一个回合：发一条会停在半路的消息，等假模型接口领走它。返回放行的把手。 */
async function holdTurn(agentId: string, marker: string) {
  const held = environment.fakeModel.script({
    whenUserSays: marker,
    reply: { kind: 'text', text: 'a long answer' },
    isHeld: true,
  });
  await session.send(agentId, message(marker), 'interrupt');
  await held.taken;
  return held;
}

async function watchQueue(agentId: string) {
  const feed = await session.queues.acquire(agentId);
  const states: QueueState[] = [];
  feed.subscribe((state) => states.push(state));
  const waitFor = (check: (state: QueueState) => boolean, label: string) =>
    waitUntil(async () => {
      const latest = states.at(-1);
      return latest !== undefined && check(latest) ? latest : undefined;
    }, label);
  return { waitFor };
}

// 只有回复和工具调用这两类条目能带回合统计
function metricLabelsOf(item: ChatItem): string[] | undefined {
  return 'turnMetrics' in item ? item.turnMetrics?.map((metric) => metric.label) : undefined;
}

describe('回合统计', () => {
  test('一轮跑完：尾巴那一条带上这一轮的统计，实时的跟拉回来的一样；对话上有最近一次的用量和会话累计', async () => {
    environment.fakeModel.script({
      whenUserSays: 'MARK_STATS',
      reply: { kind: 'text', text: 'stats answer' },
    });
    const agentId = await createAgent('please MARK_STATS');
    const live = await watchTimeline(agentId);
    const items = await expectLiveEqualsFetched(agentId, live);
    expect(items.map((item) => [item.kind, metricLabelsOf(item)])).toEqual([
      ['message.user', undefined],
      ['message.assistant', expect.arrayContaining(['Model', 'Elapsed', 'Tokens'])],
    ]);
    const agent = await session.getAgent(agentId);
    expect(agent.activeTurn).toBeNull();
    expect(agent.usage).toMatchObject({
      inputTokens: expect.any(Number),
      outputTokens: expect.any(Number),
    });
    expect(agent.sessionMetrics.map((metric) => metric.label)).toContain('Tokens');
  });

  test('回合在跑时对话上有这一轮的 id 和开始时间，跑完变回 null', async () => {
    const agentId = await createAgent('hello active turn');
    await waitForIdle(agentId);
    const held = await holdTurn(agentId, 'MARK_ACTIVE_TURN');
    const running = await waitForAgent(
      agentId,
      (agent) => agent.activeTurn !== null,
      '正在跑的回合',
    );
    expect(running.activeTurn).toEqual({
      turnId: expect.any(String),
      startedAt: expect.any(String),
    });
    held.release();
    await waitForAgent(
      agentId,
      (agent) => agent.status === 'idle' && agent.activeTurn === null,
      '回合结束',
    );
  });
});

describe('后台任务', () => {
  test('claude 把命令留在后台跑：订阅里出现这一件，对话上的个数跟着变；停掉以后清单空了', async () => {
    environment.fakeModel.script({
      whenUserSays: 'MARK_BACKGROUND',
      reply: {
        kind: 'tool-use',
        name: 'Bash',
        input: { command: 'sleep 300', run_in_background: true },
      },
    });
    const agentId = await createAgent('please MARK_BACKGROUND');
    const states: BackgroundWorkState[] = [];
    // 对话刚建时引擎手里还没有它的清单，订得上、开场是空的；后台命令起来以后靠推送拿到
    const opening = await session.backgroundWork.subscribe(agentId, (state) => states.push(state));
    const latest = () => states.at(-1) ?? opening;
    const running = await waitUntil(async () => {
      const [item] = latest().items;
      return item?.command === 'sleep 300' ? item : undefined;
    }, '后台任务出现');
    expect(running).toMatchObject({ kind: 'shell', canStop: true });
    expect(Object.keys(running).toSorted()).toEqual([
      'canStop',
      'command',
      'description',
      'id',
      'kind',
      'startedAt',
    ]);
    await waitForAgent(agentId, (agent) => agent.backgroundWork?.runningCount === 1, '个数是 1');

    await session.stopBackgroundWork(agentId, running.id);
    await waitUntil(async () => (latest().items.length === 0 ? true : undefined), '清单空了');
    await waitForAgent(agentId, (agent) => agent.backgroundWork?.count === 0, '个数归零');
    await expectCode(session.stopBackgroundWork(agentId, running.id), 'NOT_FOUND');
  });
});

/** 再说一轮：发一条带标记的消息，等这一轮的回复进了条目流、回到空闲。返回这条消息。 */
async function sayAndWait(agentId: string, marker: string, reply: string) {
  environment.fakeModel.script({ whenUserSays: marker, reply: { kind: 'text', text: reply } });
  const sent = message(`please ${marker}`);
  await session.send(agentId, sent, 'interrupt');
  await waitUntil(async () => {
    const page = await session.fetchTimeline(agentId, { direction: 'tail', limit: 200 });
    const hasReply = page.items.some(
      (item) => item.kind === 'message.assistant' && item.data.text === reply,
    );
    return hasReply ? true : undefined;
  }, `${marker} 的回复`);
  await waitForIdle(agentId);
  return sent;
}

describe('撤回', () => {
  test('支持哪几种：claude 三种都行，codex 只能撤对话', async () => {
    const claude = await createAgent('hello rewind flags');
    const codex = await createAgent('hello rewind flags', 'codex');
    expect((await waitForIdle(claude)).rewind).toEqual({
      conversation: true,
      files: true,
      both: true,
    });
    expect((await waitForIdle(codex)).rewind).toEqual({
      conversation: true,
      files: false,
      both: false,
    });
    await expectCode(session.rewind(codex, { messageId: 'whatever', mode: 'files' }), 'CONFLICT');
  });

  test('说两轮以后撤回第二条：实时那份和拉回来的历史都只剩第一轮，之后照常能接着说', async () => {
    environment.fakeModel.script({
      whenUserSays: 'MARK_REWIND_ONE',
      reply: { kind: 'text', text: 'the first answer' },
    });
    const agentId = await createAgent('please MARK_REWIND_ONE');
    await waitForIdle(agentId);
    const second = await sayAndWait(agentId, 'MARK_REWIND_TWO', 'the second answer');
    const live = await watchTimeline(agentId);
    expect(live.sorted().map((item) => item.kind)).toEqual([
      'message.user',
      'message.assistant',
      'message.user',
      'message.assistant',
    ]);

    await session.rewind(agentId, { messageId: second.messageId, mode: 'conversation' });
    const items = await expectLiveEqualsFetched(agentId, live);
    expect(items.map((item) => [item.kind, item.data])).toEqual([
      ['message.user', expect.objectContaining({ text: 'please MARK_REWIND_ONE' })],
      ['message.assistant', { text: 'the first answer' }],
    ]);

    await sayAndWait(agentId, 'MARK_REWIND_THREE', 'the third answer');
    const after = await expectLiveEqualsFetched(agentId, live);
    expect(after.map((item) => item.kind)).toEqual([
      'message.user',
      'message.assistant',
      'message.user',
      'message.assistant',
    ]);
    expect(after.at(-1)?.data).toEqual({ text: 'the third answer' });
  });

  test('撤回一条不存在的消息：回 CONFLICT（rejected），对话没变', async () => {
    const agentId = await createAgent('hello rewind miss');
    await waitForIdle(agentId);
    const before = await session.fetchTimeline(agentId, { direction: 'tail', limit: 200 });
    const attempt = session.rewind(agentId, { messageId: randomUUID(), mode: 'conversation' });
    await expectCode(attempt, 'CONFLICT');
    await expect(attempt).rejects.toMatchObject({ details: { reason: 'rejected' } });
    const after = await session.fetchTimeline(agentId, { direction: 'tail', limit: 200 });
    expect(after.items.map((item) => item.id)).toEqual(before.items.map((item) => item.id));
  });
});

/** claude 起子 agent 用的工具名：从它最近一次请求里给模型的工具里找。 */
function subagentToolName(): string {
  const offered =
    environment.fakeModel.requests.findLast(
      (request) => request.api === 'anthropic-messages' && request.toolNames.length > 0,
    )?.toolNames ?? [];
  const name = offered.find((tool) => tool === 'Agent' || tool === 'Task');
  if (name === undefined) {
    throw new Error(`claude 没给起子 agent 的工具：${offered.join('、')}`);
  }
  return name;
}

function latestSubagent(events: readonly SubagentEvent[]): Subagent | undefined {
  const latest = events.findLast((event) => event.kind === 'upsert');
  return latest?.kind === 'upsert' ? latest.subagent : undefined;
}

describe('子 agent', () => {
  test('claude 起一个子 agent：列表里出现、跑完变 completed，toolCallId 对得上 tool.subAgent；它的过程实时那份跟拉回来的一样', async () => {
    const agentId = await createAgent('hello subagent');
    await waitForIdle(agentId);
    const events: SubagentEvent[] = [];
    const opening = await session.subagents.subscribe(agentId, (event) => events.push(event));
    expect(opening).toEqual({ items: [] });
    const subReply = environment.fakeModel.script({
      whenUserSays: 'MARK_SUB_TASK',
      reply: { kind: 'text', text: 'the sub answer' },
      isHeld: true,
    });
    environment.fakeModel.script({
      whenUserSays: 'MARK_SPAWN',
      reply: {
        kind: 'tool-use',
        name: subagentToolName(),
        input: {
          description: 'look into it',
          prompt: 'please MARK_SUB_TASK',
          subagent_type: 'general-purpose',
        },
      },
    });
    await session.send(agentId, message('please MARK_SPAWN'), 'interrupt');
    await subReply.taken;
    const running = await waitUntil(async () => latestSubagent(events), '子 agent 出现');
    expect(running).toMatchObject({
      parentSubagentId: null,
      provider: 'claude',
      title: 'general-purpose',
      description: 'look into it',
      status: 'running',
    });
    const ref = { agentId, subagentId: running.id };
    const feed = await session.subagentTimelines.acquire(ref);
    const live = new Map<string, ChatItem>();
    const subOpening = await feed.subscribe(undefined, {
      push: (item) => live.set(item.id, item),
      refresh: (item) => live.set(item.id, item),
      retire: () => undefined,
      reset: () => undefined,
    });
    for (const item of subOpening.page.items) {
      live.set(item.id, item);
    }
    subReply.release();
    const completed = await waitUntil(async () => {
      const latest = latestSubagent(events);
      return latest?.status === 'completed' ? latest : undefined;
    }, '子 agent 跑完');
    await waitForIdle(agentId);
    const fetched = await session.fetchSubagentTimeline(ref, { direction: 'tail' });
    expect(fetched.items.map((item) => item.kind)).toEqual(['message.user', 'message.assistant']);
    await vi.waitFor(() => {
      const sorted = [...live.values()].toSorted(
        (a, b) => a.position.seqStart - b.position.seqStart,
      );
      expect(comparable(sorted)).toEqual(comparable(fetched.items));
    }, LIVE_CATCH_UP);
    const parent = await session.fetchTimeline(agentId, { direction: 'tail', limit: 200 });
    const spawn = parent.items.find((item) => item.kind === 'tool.subAgent');
    expect(spawn?.kind === 'tool.subAgent' ? spawn.data.callId : undefined).toBe(
      completed.toolCallId,
    );
    expect(JSON.stringify(completed)).not.toMatch(ENGINE_NAME);
  });

  test('没有这个子 agent：拉过程回 NOT_FOUND', async () => {
    const agentId = await createAgent('hello no subagent');
    await waitForIdle(agentId);
    const attempt = session.fetchSubagentTimeline(
      { agentId, subagentId: 'missing' },
      { direction: 'tail' },
    );
    await expect(attempt).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('分叉', () => {
  test('说两轮，从第一轮的尾巴分叉：带了第一轮、没带第二轮；带着它新建对话，模型收到的请求里有那段历史', async () => {
    environment.fakeModel.script({
      whenUserSays: 'MARK_FORK_ONE',
      reply: { kind: 'text', text: 'the first fork answer' },
    });
    const agentId = await createAgent('please MARK_FORK_ONE');
    await waitForIdle(agentId);
    await sayAndWait(agentId, 'MARK_FORK_TWO', 'the second fork answer');
    const page = await session.fetchTimeline(agentId, { direction: 'tail', limit: 200 });
    const firstReply = page.items.find(
      (item) => item.kind === 'message.assistant' && item.data.text === 'the first fork answer',
    );
    expect(firstReply).toBeDefined();
    const boundary = {
      epoch: firstReply?.position.epoch ?? '',
      seq: firstReply?.position.seqEnd ?? 0,
    };

    const attachment = await session.forkContext(agentId, boundary);
    expect(attachment).toMatchObject({ kind: 'chatHistory', itemCount: 2, sourceAgentId: agentId });
    expect(attachment.text).toContain('the first fork answer');
    expect(attachment.text).not.toContain('the second fork answer');
    const whole = await session.forkContext(agentId, undefined);
    expect(whole.text).toContain('the second fork answer');

    const forked = message('please MARK_FORKED');
    const forkedId = randomUUID();
    await session.createAgent({
      agentId: forkedId,
      workspaceId,
      provider: 'claude',
      message: { ...forked, attachments: [attachment] },
    });
    await waitForIdle(forkedId);
    const requests = environment.fakeModel.requestsMentioning('MARK_FORKED');
    expect(requests.some((request) => request.bodyText.includes('the first fork answer'))).toBe(
      true,
    );
  });

  test('边界已经不在对话里：回 CONFLICT（rejected）', async () => {
    const agentId = await createAgent('hello fork miss');
    await waitForIdle(agentId);
    const attempt = session.forkContext(agentId, { epoch: 'another-epoch', seq: 1 });
    await expect(attempt).rejects.toMatchObject({
      code: 'CONFLICT',
      details: { reason: 'rejected' },
    });
  });
});

// 1×1 的 png，引擎按图片收得下
const PIXEL_PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

describe('附件（需求 0064）', () => {
  test('交一张图和一个文件给引擎存，带着发：模型收到图片和那个文件的路径；历史里那条消息记着图片、不记文件', async () => {
    const imagePath = join(environment.projectDirectory, 'pixel.png');
    const notesPath = join(environment.projectDirectory, 'notes.md');
    await writeFile(imagePath, Buffer.from(PIXEL_PNG, 'base64'));
    await writeFile(notesPath, '# notes');
    const image = await session.uploadAttachment({ kind: 'path', path: imagePath });
    const notes = await session.uploadAttachment({ kind: 'path', path: notesPath });
    expect(image).toMatchObject({ kind: 'uploadedFile', role: 'image', name: 'pixel.png' });
    expect(notes).toMatchObject({ role: 'file', name: 'notes.md', mimeType: 'text/markdown' });
    // 引擎存的是一份拷贝，在它自己的上传目录里；看图读回来的就是那张图
    expect(image.path).not.toBe(imagePath);
    await expect(session.readUpload(image.path)).resolves.toEqual({
      data: PIXEL_PNG,
      mimeType: 'image/png',
    });

    const agentId = randomUUID();
    await session.createAgent({
      agentId,
      workspaceId,
      provider: 'claude',
      message: { ...message('please MARK_ATTACHED'), attachments: [image, notes] },
    });
    await waitForIdle(agentId);
    const [request] = environment.fakeModel.requestsMentioning('MARK_ATTACHED');
    expect(request?.bodyText).toContain('"type":"image"');
    expect(request?.bodyText).toContain(notes.path);

    const page = await session.fetchTimeline(agentId, { direction: 'tail', limit: 50 });
    const sent = page.items.find((item) => item.kind === 'message.user');
    expect(sent?.kind === 'message.user' ? sent.data.images : undefined).toMatchObject([
      { id: image.id, name: 'pixel.png', mimeType: 'image/png' },
    ]);
  });

  test('只有图片、没有文字也能发', async () => {
    const pasted = await session.uploadAttachment({
      kind: 'data',
      name: 'paste.png',
      mimeType: 'image/png',
      data: PIXEL_PNG,
    });
    const agentId = randomUUID();
    await session.createAgent({
      agentId,
      workspaceId,
      provider: 'claude',
      message: { ...message(''), attachments: [pasted] },
    });
    await waitForIdle(agentId);
    const page = await session.fetchTimeline(agentId, { direction: 'tail', limit: 50 });
    const sent = page.items.find((item) => item.kind === 'message.user');
    expect(sent?.data).toMatchObject({ text: '', images: [{ name: 'paste.png' }] });
  });
});

describe('改名和恢复归档', () => {
  test('改名后列表里的标题变了；归档再恢复，archivedAt 回到 null', async () => {
    const agentId = await createAgent('hello rename');
    await waitForIdle(agentId);
    await session.rename(agentId, '改过的标题');
    await waitForAgent(agentId, (agent) => agent.title === '改过的标题', '标题改好');
    await session.archive(agentId);
    await waitForAgent(agentId, (agent) => agent.archivedAt !== null, '归档');
    const restored = await session.unarchive(agentId);
    expect(restored).toMatchObject({ id: agentId, archivedAt: null, title: '改过的标题' });
    await waitForAgent(agentId, (agent) => agent.archivedAt === null, '列表里恢复');
  });

  test('没归档的对话恢复归档：原样返回，正在跑的回合不被打断', async () => {
    const agentId = await createAgent('hello unarchive running');
    await waitForIdle(agentId);
    const held = await holdTurn(agentId, 'MARK_UNARCHIVE_RUNNING');
    const returned = await session.unarchive(agentId);
    expect(returned).toMatchObject({ archivedAt: null, status: 'running' });
    expect((await session.getAgent(agentId)).status).toBe('running');
    held.release();
    await waitForIdle(agentId);
    const page = await session.fetchTimeline(agentId, { direction: 'tail', limit: 200 });
    const replies = page.items.filter((item) => item.kind === 'message.assistant');
    expect(replies.at(-1)?.data).toEqual({ text: 'a long answer' });
  });
});

/** 这个提供方上跟对话现在不一样的一组模型、思考强度、模式。 */
async function choicesFor(provider: string, agent: Agent) {
  const providers = await session.listProviders();
  const info = providers.find((entry) => entry.id === provider);
  const model = info?.models.find(
    (entry) => entry.id !== agent.model && entry.thinkingOptions.length > 0,
  );
  const thinking = model?.thinkingOptions.find(
    (option) => option.id !== model.defaultThinkingOptionId,
  );
  const mode = info?.modes.find((entry) => entry.id !== agent.currentModeId);
  if (model === undefined || thinking === undefined || mode === undefined) {
    throw new Error(`${provider} 没有可以换的模型、思考强度或模式：${JSON.stringify(info)}`);
  }
  return { model: model.id, thinkingOptionId: thinking.id, modeId: mode.id };
}

describe('改设置', () => {
  test.each(['claude', 'codex'] as const)(
    '%s 一次改模型、思考强度、模式，读回的对话对得上',
    async (provider) => {
      const agentId = await createAgent(`hello config ${provider}`, provider);
      const before = await waitForIdle(agentId);
      const choice = await choicesFor(provider, before);
      const applied = await session.applyConfig(agentId, { expectedProvider: provider, ...choice });
      const expected = {
        model: choice.model,
        thinkingOptionId: choice.thinkingOptionId,
        currentModeId: choice.modeId,
      };
      expect(applied).toMatchObject(expected);
      expect(await session.getAgent(agentId)).toMatchObject(expected);
    },
  );

  test('expectedProvider 对不上回 CONFLICT，对话没变', async () => {
    const agentId = await createAgent('hello config conflict');
    const before = await waitForIdle(agentId);
    const choice = await choicesFor('claude', before);
    await expectCode(
      session.applyConfig(agentId, { expectedProvider: 'codex', ...choice }),
      'CONFLICT',
    );
    const after = await session.getAgent(agentId);
    expect([after.model, after.thinkingOptionId, after.currentModeId]).toEqual([
      before.model,
      before.thinkingOptionId,
      before.currentModeId,
    ]);
  });
});

describe('清除未读', () => {
  test('回合结束后 requiresAttention 为真，清除后为假', async () => {
    const agentId = await createAgent('hello attention');
    const finished = await waitForAgent(
      agentId,
      (agent) => agent.status === 'idle' && agent.requiresAttention,
      '回合结束标未读',
    );
    expect(finished.attentionReason).toBe('finished');
    await session.clearAttention(agentId);
    await waitForAgent(agentId, (agent) => !agent.requiresAttention, '未读清掉');
    expect((await session.getAgent(agentId)).requiresAttention).toBe(false);
  });

  test('标回未读（需求 0159）：清掉以后再标上又亮，引擎推新快照也不丢；再清掉就没了', async () => {
    const agentId = await createAgent('hello unread again');
    await waitForAgent(agentId, (agent) => agent.status === 'idle', '回合结束');
    await session.clearAttention(agentId);
    await waitForAgent(agentId, (agent) => !agent.requiresAttention, '未读清掉');
    await session.markUnread(agentId);
    expect(session.agents.get(agentId)).toMatchObject({
      requiresAttention: true,
      attentionReason: 'finished',
    });
    await session.rename(agentId, '标回未读以后改个名');
    await waitForAgent(agentId, (agent) => agent.title === '标回未读以后改个名', '改名推过来');
    expect(session.agents.get(agentId)?.requiresAttention).toBe(true);
    await session.clearAttention(agentId);
    await waitForAgent(agentId, (agent) => !agent.requiresAttention, '标记清掉');
  });
});

describe('重开对话', () => {
  test('空闲的对话重开后照常能发消息，历史还在', async () => {
    const agentId = await createAgent('hello before reload');
    await waitForIdle(agentId);
    const reloaded = await session.reload(agentId);
    expect(reloaded).toMatchObject({ id: agentId, archivedAt: null });
    await session.send(agentId, message('hello after reload'), 'interrupt');
    await waitForAgent(
      agentId,
      (agent) => agent.status === 'idle' && agent.lastUserMessageAt !== reloaded.lastUserMessageAt,
      '重开后发的消息跑完',
    );
    const page = await session.fetchTimeline(agentId, { direction: 'tail', limit: 200 });
    const texts = page.items
      .filter((item) => item.kind === 'message.user')
      .map((item) => item.data);
    expect(texts).toEqual([
      expect.objectContaining({ text: 'hello before reload' }),
      expect.objectContaining({ text: 'hello after reload' }),
    ]);
  });

  test('正在跑的对话重开：回合被打断、停在半路的回复不再写完，回到空闲后照常能发消息', async () => {
    const agentId = await createAgent('hello reload running');
    await waitForIdle(agentId);
    await holdTurn(agentId, 'MARK_RELOAD_RUNNING');
    const reloaded = await session.reload(agentId);
    expect(reloaded.status).not.toBe('running');
    await session.send(agentId, message('hello after running reload'), 'interrupt');
    await waitForAgent(
      agentId,
      (agent) => agent.status === 'idle' && agent.lastUserMessageAt !== reloaded.lastUserMessageAt,
      '重开后发的消息跑完',
    );
    const page = await session.fetchTimeline(agentId, { direction: 'tail', limit: 200 });
    const replies = page.items.filter((item) => item.kind === 'message.assistant');
    expect(replies.map((item) => item.data)).not.toContainEqual({ text: 'a long answer' });
  });
});

describe('排队的撤回和提前', () => {
  test('撤回一条回那一条、队里只剩另一条；提前发出另一条后排队清空；撤回不存在的回 NOT_FOUND', async () => {
    const agentId = await createAgent('start withdraw test');
    await waitForIdle(agentId);
    const queue = await watchQueue(agentId);
    const held = await holdTurn(agentId, 'MARK_WITHDRAW_HOLD');
    const pixel = await session.uploadAttachment({
      kind: 'data',
      name: 'queued.png',
      mimeType: 'image/png',
      data: PIXEL_PNG,
    });
    const first = await session.send(
      agentId,
      { ...message('queued to withdraw'), attachments: [pixel] },
      'queue',
    );
    const second = await session.send(agentId, message('MARK_PROMOTED now'), 'queue');
    if (first.deliveryStatus !== 'queued' || second.deliveryStatus !== 'queued') {
      throw new Error('两条都应该排进队列');
    }
    const both = await queue.waitFor((state) => state.items.length === 2, '排队里有两条');
    const queuedImage = { kind: 'uploadedFile', role: 'image', id: pixel.id, name: 'queued.png' };
    expect(both.items[0]?.attachments).toMatchObject([queuedImage]);
    const withdrawn = await session.withdrawQueued(agentId, first.queuedMessageId);
    // 撤回的那一条带着它的附件，界面能原样放回草稿
    expect(withdrawn).toMatchObject({
      id: first.queuedMessageId,
      text: 'queued to withdraw',
      attachments: [queuedImage],
    });
    const remaining = await queue.waitFor((state) => state.items.length === 1, '只剩一条');
    expect(remaining.items[0]).toMatchObject({ id: second.queuedMessageId });
    await expectCode(session.withdrawQueued(agentId, first.queuedMessageId), 'NOT_FOUND');
    await session.promoteQueued(agentId, second.queuedMessageId, 'interrupt');
    await queue.waitFor((state) => state.items.length === 0, '排队清空');
    held.release();
    await waitUntil(
      async () =>
        environment.fakeModel.requestsMentioning('MARK_PROMOTED').length > 0 ? true : undefined,
      '提前的那条发给了模型',
    );
    await waitForIdle(agentId);
    expect(environment.fakeModel.requestsMentioning('queued to withdraw')).toEqual([]);
  });
});

const QUESTIONS = [
  {
    question: 'Which database should we use?',
    header: 'Database',
    options: [
      { label: 'Postgres', description: 'Relational' },
      { label: 'SQLite', description: 'Embedded' },
    ],
    multiSelect: false,
  },
  {
    question: 'Which features do you want?',
    header: 'Features',
    options: [
      { label: 'Auth', description: 'Sign in' },
      { label: 'Search', description: 'Full text' },
    ],
    multiSelect: true,
  },
];

describe('提问条目', () => {
  test('claude 调 AskUserQuestion：出提问的待处理请求，回答后条目变成带答案的 tool.question，实时的跟拉回来的一样', async () => {
    environment.fakeModel.script({
      whenUserSays: 'MARK_QUESTION',
      reply: { kind: 'tool-use', name: 'AskUserQuestion', input: { questions: QUESTIONS } },
    });
    const agentId = await createAgent('please MARK_QUESTION');
    const live = await watchTimeline(agentId);
    const pending = await waitForAgent(
      agentId,
      (agent) => agent.pendingPermissions.length > 0,
      '提问的待处理请求',
    );
    const request = pending.pendingPermissions[0];
    expect(request).toMatchObject({ kind: 'question', name: 'AskUserQuestion' });
    const asking = await waitUntil(
      async () => live.sorted().find((item) => item.kind === 'tool.question'),
      '还没答的提问条目',
    );
    expect(asking.data).toMatchObject({ status: 'running', detail: { answers: null } });
    await session.respond(agentId, request?.id ?? '', {
      behavior: 'allow',
      updatedInput: {
        answers: {
          [QUESTIONS[0]?.question ?? '']: 'Postgres',
          [QUESTIONS[1]?.question ?? '']: 'Auth, Search',
        },
      },
    });
    const items = await expectLiveEqualsFetched(agentId, live);
    const question = items.find((item) => item.kind === 'tool.question');
    expect(question?.data).toEqual({
      callId: expect.any(String),
      name: 'AskUserQuestion',
      status: 'completed',
      error: null,
      detail: { questions: QUESTIONS, answers: ['Postgres', 'Auth, Search'] },
    });
  });
});

describe('列命令', () => {
  const SKILL = '---\nname: project-skill\ndescription: a project level skill\n---\nbody\n';
  const PROVIDERS = ['claude', 'codex'] as const;
  let skillWorkspaceId = '';

  beforeAll(async () => {
    const directory = join(environment.root, 'skills-project');
    // claude、codex 各自认的项目级 skill 目录
    for (const parent of ['.claude', '.agents']) {
      const skillDirectory = join(directory, parent, 'skills/project-skill');
      await mkdir(skillDirectory, { recursive: true });
      await writeFile(join(skillDirectory, 'SKILL.md'), SKILL);
    }
    skillWorkspaceId = (await session.openWorkspace(directory)).id;
    await waitUntil(async () => {
      const providers = await session.listProviders();
      const ready = providers.filter((provider) => provider.status === 'ready');
      return ready.length === PROVIDERS.length ? true : undefined;
    }, '两家提供方都加载完');
  });

  test.each(PROVIDERS)(
    '%s 的草稿：有自带的命令、全局的 skill；选了目录多出目录里的 skill；不多出对话和目录',
    async (provider) => {
      const agentsBefore = session.agents.filter(() => true).length;
      const workspacesBefore = session.workspaces.filter(() => true).length;
      const withoutWorkspace = await session.listDraftCommands({ provider });
      const inWorkspace = await session.listDraftCommands({
        provider,
        workspaceId: skillWorkspaceId,
      });
      expect(withoutWorkspace).toContainEqual(
        expect.objectContaining({ name: 'compact', kind: 'command' }),
      );
      const names = withoutWorkspace.map((command) => command.name);
      expect(names).toContain('user-skill');
      expect(names).not.toContain('project-skill');
      expect(inWorkspace).toContainEqual(
        expect.objectContaining({ name: 'project-skill', kind: 'skill', argumentHint: null }),
      );
      expect(session.agents.filter(() => true)).toHaveLength(agentsBefore);
      expect(session.workspaces.filter(() => true)).toHaveLength(workspacesBefore);
    },
  );

  test.each(PROVIDERS)(
    '%s 的对话：列出来的跟同样选择的草稿一样；归档以后回 CONFLICT',
    async (provider) => {
      const agentId = randomUUID();
      const choice = { provider, workspaceId: skillWorkspaceId };
      await session.createAgent({ agentId, ...choice, message: message('hello') });
      await waitForIdle(agentId);
      await expect(session.listCommands(agentId)).resolves.toEqual(
        await session.listDraftCommands(choice),
      );
      await session.archive(agentId);
      await expect(session.listCommands(agentId)).rejects.toMatchObject({ code: 'CONFLICT' });
    },
  );
});

describe('找目录里的文件', () => {
  test('按名字、按相对路径找；没写字给第一层；不给 .gitignore 忽略的和目录外面的', async () => {
    const directory = join(environment.root, 'search-project');
    await mkdir(join(directory, 'src/deep'), { recursive: true });
    await mkdir(join(directory, 'ignored'));
    for (const file of ['src/deep/apple.ts', 'ignored/apple.log', 'readme.md']) {
      await writeFile(join(directory, file), '');
    }
    await writeFile(join(directory, '.gitignore'), 'ignored\n');
    execFileSync('git', ['init', '--quiet'], { cwd: directory, env: environmentOutsideHook() });
    const { id } = await session.openWorkspace(directory);

    await expect(session.searchFiles(id, { query: 'app' })).resolves.toEqual([
      { path: 'src/deep/apple.ts', kind: 'file' },
    ]);
    await expect(session.searchFiles(id, { query: 'src/de' })).resolves.toContainEqual({
      path: 'src/deep',
      kind: 'dir',
    });
    await expect(session.searchFiles(id, { query: '' })).resolves.toEqual([
      { path: 'src', kind: 'dir' },
      { path: 'readme.md', kind: 'file' },
    ]);
    await expect(session.searchFiles(id, { query: '', limit: 1 })).resolves.toHaveLength(1);
    await expect(session.searchFiles(id, { query: '../' })).resolves.toEqual([]);
  });
});

describe('目录的名字', () => {
  test('git 仓库的目录也叫目录名，不叫引擎起的当前分支名', async () => {
    const directory = join(environment.root, 'named-project');
    await mkdir(directory);
    const git = (...args: string[]) =>
      execFileSync('git', args, { cwd: directory, env: environmentOutsideHook() });
    git('init', '--quiet', '--initial-branch', 'feature-x');
    git(
      '-c',
      'user.name=tester',
      '-c',
      'user.email=tester@example.invalid',
      'commit',
      '--allow-empty',
      '--quiet',
      '-m',
      'init',
    );
    // 引擎这边：git 仓库的名字是它按当前分支推出来的
    const { workspace } = await engine.client.openProject(directory);
    expect(workspace?.name).toBe('feature-x');

    const opened = await session.openWorkspace(directory);
    expect(opened.name).toBe('named-project');
    await vi.waitFor(() => {
      expect(session.workspaces.get(opened.id)?.name).toBe('named-project');
    }, LIVE_CATCH_UP);
  });
});

describe('私有目录', () => {
  test('不带目录建对话，重放同一个请求：只有一个私有目录、一个目录（private）、一个对话、一条用户消息', async () => {
    const agentId = randomUUID();
    const input = { agentId, provider: 'claude' as const, message: message('hello private') };
    const first = await session.createAgent(input);
    const replayed = await session.createAgent(input);
    expect(replayed.id).toBe(first.id);
    expect(replayed.workspaceId).toBe(first.workspaceId);
    const privateRoot = join(environment.openatelierHome, PRIVATE_WORKSPACES_DIRECTORY);
    expect(await readdir(privateRoot)).toContain(agentId);
    const directory = await realpath(join(privateRoot, agentId));
    expect(first.cwd).toBe(directory);
    const privateWorkspaces = session.workspaces.filter(
      (workspace) => workspace.path === directory,
    );
    expect(privateWorkspaces).toEqual([
      expect.objectContaining({ id: first.workspaceId, kind: 'private', name: agentId }),
    ]);
    await waitForIdle(agentId);
    expect(session.agents.filter((agent) => agent.workspaceId === first.workspaceId)).toHaveLength(
      1,
    );
    const page = await session.fetchTimeline(agentId, { direction: 'tail', limit: 200 });
    expect(page.items.filter((item) => item.kind === 'message.user')).toHaveLength(1);
    expect(session.workspaces.get(workspaceId)?.kind).toBe('project');
  });
});

describe('系统报错', () => {
  // 主人 2026-12-08 定：CLI 被杀、崩溃时画成出错的样子，不再跟回复长得一样（引擎自己的客户端当普通回复画）
  test('回合跑到一半 CLI 被杀：引擎记一条「[System Error] 」开头的回复，我们翻成出错条目，前面已经回出来的那段还是回复', async () => {
    const heldReply = 'half of an answer that never finishes';
    const held = environment.fakeModel.script({
      whenUserSays: 'MARK_KILL_CLI',
      reply: { kind: 'text', text: heldReply },
      isHeld: true,
    });
    const before = new Set(
      (await cliProcesses(engine.runtime.supervisorPid ?? 0)).map(({ pid }) => pid),
    );
    const agentId = await createAgent('please MARK_KILL_CLI');
    await held.taken;
    const live = await watchTimeline(agentId);
    const ours = (await cliProcesses(engine.runtime.supervisorPid ?? 0)).filter(
      ({ pid }) => !before.has(pid),
    );
    expect(ours).toHaveLength(1);

    process.kill(ours[0]?.pid ?? 0, 'SIGKILL');
    const failure = await waitUntil(async () => {
      const page = await engine.client.fetchAgentTimeline(agentId, {
        direction: 'tail',
        limit: 200,
      });
      return page.entries.find(
        ({ item }) => item.type === 'assistant_message' && item.text.startsWith(SYSTEM_ERROR),
      );
    }, '引擎记下系统报错');
    held.release();
    // 引擎这边：报错记成一条不带回合号的回复，我们靠「没有回合号」把它跟模型自己的回复分开
    expect(failure.turnId).toBeUndefined();
    const failureText = failure.item.type === 'assistant_message' ? failure.item.text : '';

    const fetched = await session.fetchTimeline(agentId, { direction: 'tail', limit: 200 });
    const errors = fetched.items.filter((item) => item.kind === 'error');
    expect(errors.map((item) => item.data)).toEqual([
      { message: failureText.slice(SYSTEM_ERROR.length) },
    ]);
    // 已经回出来的那半段是假模型那段回复的开头：没被吞、没被改，也没拼上报错
    const replyText = fetched.items
      .flatMap((item) => (item.kind === 'message.assistant' ? [item.data.text] : []))
      .join('');
    expect(replyText.length).toBeGreaterThan(0);
    expect(heldReply.startsWith(replyText)).toBe(true);
    await vi.waitFor(() => {
      expect(comparable(live.sorted())).toEqual(comparable(fetched.items));
    }, LIVE_CATCH_UP);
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
    session = await EngineSession.start(
      new EngineGateway(engine.runtime.client),
      await sessionOptions(),
    );
    const after = await watchTimeline(agentId, cursor);
    expect(after.opening.mode).toBe('changes');
    expect(after.opening.page.items).toEqual([]);
    expect(after.opening.position).toEqual(cursor);
  });
});
