/**
 * 不稳定点：对话的各项行为。每个 describe 的名字就是 README 关注清单里的一组：工作区、建对话、标签和未读、
 * 待处理请求、插话排队停止、换提供方、条目流、空闲不起进程。直接用运行时拿到的引擎客户端调方法。
 */
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import type { EngineClient } from '../src/host/runtime/engine-runtime.ts';
import {
  createConversation,
  sendMessage,
  startEngine,
  waitForTurnEnd,
  type ConversationInput,
  type EngineSession,
} from './support/engine-session.ts';
import {
  createIsolatedEnvironment,
  type IsolatedEnvironment,
} from './support/isolated-environment.ts';
import { cliProcesses } from './support/processes.ts';
import { waitUntil } from './support/waiting.ts';

let environment: IsolatedEnvironment;
let session: EngineSession;
let workspaceId = '';
// 「建对话」那一组建的对话，条目流和空闲不起进程两组接着用
let pagedConversation = '';
let cursorBeforeRestart: { epoch: string; seq: number } | undefined;
// 我们建的对话都打这个标签（对话服务按它认自己的对话）
const MANAGED_LABEL = { 'oa.managed': 'true' };

beforeAll(async () => {
  environment = await createIsolatedEnvironment();
  session = await startEngine(environment);
});

afterAll(async () => {
  await session?.runtime.stop();
  await environment?.dispose();
});

function client(): EngineClient {
  return session.client;
}

function conversation(
  prompt: string,
  overrides: Partial<ConversationInput> = {},
): ConversationInput {
  return {
    workspaceId,
    cwd: environment.projectDirectory,
    provider: 'claude',
    prompt,
    ...overrides,
  };
}

async function agentSnapshot(agentId: string) {
  const result = await client().fetchAgent(agentId);
  if (result === null) {
    throw new Error(`引擎里没有对话 ${agentId}`);
  }
  return result.agent;
}

async function timelineTail(agentId: string) {
  return client().fetchAgentTimeline(agentId, { direction: 'tail', limit: 200 });
}

async function waitForTimelineText(agentId: string, text: string): Promise<void> {
  await waitUntil(async () => {
    const page = await timelineTail(agentId);
    const hasText = page.entries.some((entry) => JSON.stringify(entry.item).includes(text));
    return hasText ? true : undefined;
  }, `条目流里出现 ${text}`);
}

function firstRequestIndexSaying(text: string): number {
  return environment.fakeModel.requests.findIndex((request) => request.lastUserText.includes(text));
}

describe('工作区', () => {
  test('同一个路径打开两次得到同一个工作区，子目录得到另一个工作区（T1）', async () => {
    const first = await client().openProject(environment.projectDirectory);
    const second = await client().openProject(environment.projectDirectory);
    const sub = await client().openProject(join(environment.projectDirectory, 'sub'));
    workspaceId = first.workspace?.id ?? '';

    expect(workspaceId).not.toBe('');
    expect(second.workspace?.id).toBe(workspaceId);
    expect(sub.workspace?.id).toBeDefined();
    expect(sub.workspace?.id).not.toBe(workspaceId);
  });
});

describe('建对话', () => {
  test('带客户端生成的 agentId 和幂等键建对话；同一个请求重放拿到同一个对话，不多建', async () => {
    const agentId = randomUUID();
    const request = {
      agentId,
      provider: 'claude',
      workspaceId,
      cwd: environment.projectDirectory,
      initialPrompt: 'first message MARK_CREATE',
      clientMessageId: randomUUID(),
      idempotencyKey: `create-${agentId}`,
      labels: MANAGED_LABEL,
    };
    const created = await client().createAgent(request);
    await waitForTurnEnd(client(), agentId);
    const replayed = await client().createAgent(request);
    const listed = await client().fetchAgents({ filter: { labels: MANAGED_LABEL } });
    pagedConversation = agentId;

    expect(created.id).toBe(agentId);
    expect(replayed.id).toBe(agentId);
    expect(listed.entries.map((entry) => entry.agent.id)).toEqual([agentId]);
  });
});

describe('标签和未读', () => {
  test('回合结束标未读：requiresAttention 为真，原因是 finished', async () => {
    const agent = await agentSnapshot(pagedConversation);

    expect(agent.requiresAttention).toBe(true);
    expect(agent.attentionReason).toBe('finished');
  });

  test('按标签过滤只列出带这个标签的对话', async () => {
    const unlabeled = await createConversation(client(), conversation('no label MARK_LABEL'));
    await waitForTurnEnd(client(), unlabeled);
    const managed = await client().fetchAgents({ filter: { labels: MANAGED_LABEL } });
    const everything = await client().fetchAgents({});

    expect(managed.entries.map((entry) => entry.agent.id)).toEqual([pagedConversation]);
    expect(everything.entries.map((entry) => entry.agent.id)).toEqual(
      expect.arrayContaining([pagedConversation, unlabeled]),
    );
  });
});

describe('待处理请求', () => {
  test('模型调 Bash 时弹出 kind 为 tool 的权限请求；批准后命令执行一次；同一个请求回答两次，第二次也「成功」', async () => {
    const outputFile = join(environment.root, 'tool-ran.txt');
    environment.fakeModel.script({
      whenUserSays: 'MARK_PERMISSION',
      reply: { kind: 'tool-call', command: `echo ran >> ${outputFile}` },
    });
    const agentId = await createConversation(client(), conversation('please MARK_PERMISSION'));
    const pending = await waitUntil(async () => {
      const agent = await agentSnapshot(agentId);
      return agent.pendingPermissions[0];
    }, '权限请求');

    expect(pending.kind).toBe('tool');
    expect(pending.name).toBe('Bash');
    await client().respondToPermission(agentId, pending.id, { behavior: 'allow' });
    // 引擎对回答没有回执，同一个请求再答一次也不报错；「已在别处处理」由后面的对话服务自己判断
    await expect(
      client().respondToPermission(agentId, pending.id, { behavior: 'allow' }),
    ).resolves.toBeUndefined();
    await waitForTurnEnd(client(), agentId);

    expect(existsSync(outputFile)).toBe(true);
    expect(readFileSync(outputFile, 'utf8')).toBe('ran\n');
    expect((await agentSnapshot(agentId)).pendingPermissions).toEqual([]);
  });
});

describe('插话排队停止', () => {
  let agentId = '';

  beforeAll(async () => {
    agentId = await createConversation(client(), conversation('start MARK_QUEUE_START'));
    await waitForTurnEnd(client(), agentId);
  });

  test('回合停在半路时插话：插的话马上进条目流；claude 在这一回合结束后接着开一回合把它发给模型', async () => {
    const held = environment.fakeModel.script({
      whenUserSays: 'MARK_HOLD_STEER',
      reply: { kind: 'text', text: 'a long answer' },
      isHeld: true,
    });
    await sendMessage(client(), agentId, 'long turn MARK_HOLD_STEER');
    await held.taken;

    expect((await agentSnapshot(agentId)).status).toBe('running');
    await client().sendAgentMessage(agentId, 'steer in MARK_STEER', {
      messageId: randomUUID(),
      activeTurnBehavior: 'steer',
    });
    await waitForTimelineText(agentId, 'MARK_STEER');
    expect(environment.fakeModel.requestsMentioning('MARK_STEER')).toEqual([]);
    held.release();
    const steered = await waitUntil(
      async () => environment.fakeModel.requestsMentioning('MARK_STEER')[0],
      '插的话发给模型',
    );
    await waitForTurnEnd(client(), agentId);

    expect(steered.lastUserText).toContain('MARK_STEER');
  });

  test('回合停在半路时排队：回执是 queued，排队里按顺序看得到，没有挂起', async () => {
    const held = environment.fakeModel.script({
      whenUserSays: 'MARK_HOLD_QUEUE',
      reply: { kind: 'text', text: 'held for the queue' },
      isHeld: true,
    });
    await sendMessage(client(), agentId, 'long turn MARK_HOLD_QUEUE');
    await held.taken;
    const receipt = await client().sendAgentMessage(agentId, 'MARK_QUEUED_ONE', {
      messageId: randomUUID(),
      activeTurnBehavior: 'queue',
    });
    await client().sendAgentMessage(agentId, 'MARK_QUEUED_TWO', {
      messageId: randomUUID(),
      activeTurnBehavior: 'queue',
    });
    const queue = await client().listAgentQueue(agentId);

    expect(receipt.deliveryStatus).toBe('queued');
    expect(queue.held).toBe(false);
    expect(queue.items.map((item) => item.text)).toEqual(['MARK_QUEUED_ONE', 'MARK_QUEUED_TWO']);
  });

  test('停止：回合取消、回到空闲，排队的消息挂起（held），不会自己发出去', async () => {
    await client().cancelAgent(agentId);
    await waitUntil(
      async () => ((await agentSnapshot(agentId)).status === 'idle' ? true : undefined),
      '停止后回到空闲',
    );
    const queue = await client().listAgentQueue(agentId);

    expect(queue.held).toBe(true);
    expect(queue.items.map((item) => [item.text, item.held])).toEqual([
      ['MARK_QUEUED_ONE', true],
      ['MARK_QUEUED_TWO', true],
    ]);
    expect(environment.fakeModel.requestsMentioning('MARK_QUEUED_ONE')).toEqual([]);
  });

  test('停止后的下一条消息先发出去，挂起的排队接着发，模型都看到了', async () => {
    await sendMessage(client(), agentId, 'after the stop MARK_AFTER_CANCEL');
    await waitUntil(async () => {
      const queue = await client().listAgentQueue(agentId);
      const status = (await agentSnapshot(agentId)).status;
      const isDrained = queue.items.length === 0 && status === 'idle';
      return isDrained && firstRequestIndexSaying('MARK_QUEUED_TWO') !== -1 ? true : undefined;
    }, '排队的消息都发出去、回合结束');
    const afterCancel = firstRequestIndexSaying('MARK_AFTER_CANCEL');
    const queued = firstRequestIndexSaying('MARK_QUEUED_ONE');

    expect(afterCancel).toBeGreaterThanOrEqual(0);
    expect(queued).toBeGreaterThan(afterCancel);
  });
});

describe('换提供方', () => {
  test('claude → codex → claude：对话 id、epoch 不变，每次一条切换条目，新提供方拿到之前的上下文', async () => {
    const agentId = await createConversation(client(), conversation('origin MARK_SWITCH_ORIGIN'));
    await waitForTurnEnd(client(), agentId);
    const epoch = (await timelineTail(agentId)).epoch;

    await client().switchAgentProvider(agentId, {
      provider: 'codex',
      text: 'now codex MARK_SWITCH_TO_CODEX',
      messageId: randomUUID(),
    });
    await waitForTurnEnd(client(), agentId);
    await client().switchAgentProvider(agentId, {
      provider: 'claude',
      text: 'back to claude MARK_SWITCH_BACK',
      messageId: randomUUID(),
    });
    await waitForTurnEnd(client(), agentId);
    const page = await timelineTail(agentId);
    const toCodex = environment.fakeModel.requestsMentioning('MARK_SWITCH_TO_CODEX');
    const back = environment.fakeModel.requestsMentioning('MARK_SWITCH_BACK');

    expect(page.epoch).toBe(epoch);
    expect(page.entries.filter((entry) => entry.item.type === 'provider_switch')).toHaveLength(2);
    expect((await agentSnapshot(agentId)).provider).toBe('claude');
    expect(toCodex[0]?.api).toBe('openai-responses');
    expect(toCodex[0]?.bodyText).toContain('MARK_SWITCH_ORIGIN');
    expect(back[0]?.api).toBe('anthropic-messages');
    expect(back[0]?.bodyText).toContain('MARK_SWITCH_TO_CODEX');
  });
});

describe('条目流', () => {
  test('tail 拿最后一页，带 epoch 和游标；before、after 按游标前后翻，接得上、不重叠', async () => {
    for (const marker of ['MARK_PAGE_TWO', 'MARK_PAGE_THREE']) {
      await sendMessage(client(), pagedConversation, `page ${marker}`);
      await waitForTurnEnd(client(), pagedConversation);
    }
    const all = (await timelineTail(pagedConversation)).entries.map((entry) => entry.seqStart);
    const lastTwo = await client().fetchAgentTimeline(pagedConversation, {
      direction: 'tail',
      limit: 2,
    });
    if (lastTwo.startCursor === null || lastTwo.endCursor === null) {
      throw new Error('tail 没带游标');
    }
    const older = await client().fetchAgentTimeline(pagedConversation, {
      direction: 'before',
      cursor: lastTwo.startCursor,
      limit: 200,
    });
    if (older.endCursor === null) {
      throw new Error('before 没带游标');
    }
    const newer = await client().fetchAgentTimeline(pagedConversation, {
      direction: 'after',
      cursor: older.endCursor,
      limit: 200,
    });
    cursorBeforeRestart = lastTwo.endCursor;

    expect(all.length).toBeGreaterThanOrEqual(6);
    expect(lastTwo.entries.map((entry) => entry.seqStart)).toEqual(all.slice(-2));
    expect(lastTwo.hasOlder).toBe(true);
    expect(older.entries.map((entry) => entry.seqStart)).toEqual(all.slice(0, -2));
    expect(newer.entries.map((entry) => entry.seqStart)).toEqual(all.slice(-2));
    expect(new Set([lastTwo.epoch, older.epoch, newer.epoch]).size).toBe(1);
  });

  test('伪造的 epoch：回 reset 和 staleCursor，带最后一页', async () => {
    const page = await client().fetchAgentTimeline(pagedConversation, {
      direction: 'after',
      cursor: { epoch: 'forged-epoch', seq: 1 },
      limit: 5,
    });

    expect(page.reset).toBe(true);
    expect(page.staleCursor).toBe(true);
    expect(page.entries.length).toBeGreaterThan(0);
    expect(page.epoch).not.toBe('forged-epoch');
  });
});

describe('空闲不起进程', () => {
  test('引擎重启后，空闲对话上列、取详情、拉历史、订阅都不起 CLI 进程（T2）', async () => {
    await session.runtime.stop();
    session = await startEngine(environment);
    const supervisorPid = session.runtime.supervisorPid ?? 0;
    expect(await cliProcesses(supervisorPid)).toEqual([]);

    await client().fetchAgents({});
    await client().fetchAgent(pagedConversation);
    await timelineTail(pagedConversation);
    await client().fetchAgentTimeline(pagedConversation, {
      direction: 'after',
      cursor: cursorBeforeRestart ?? { epoch: '', seq: 0 },
      limit: 50,
    });
    const subscription = client().subscribeAgentTimeline(pagedConversation, () => undefined);
    // 要证明的是「没有起」：CLI 是异步拉起来的，所以看一段时间，期间一次都不能出现
    const observedCounts: number[] = [];
    for (let round = 0; round < 15; round += 1) {
      observedCounts.push((await cliProcesses(supervisorPid)).length);
      await sleep(200);
    }
    subscription();

    expect(Math.max(...observedCounts)).toBe(0);
  });
});

describe('条目流', () => {
  test('引擎重启后带旧游标续传：epoch 不变、不 reset，之后的新条目从游标后面接着来，没有缺口', async () => {
    const cursor = cursorBeforeRestart;
    if (cursor === undefined) {
      throw new Error('前面没记下游标');
    }
    const resumed = await client().fetchAgentTimeline(pagedConversation, {
      direction: 'after',
      cursor,
      limit: 50,
    });
    await sendMessage(client(), pagedConversation, 'after restart MARK_AFTER_RESTART');
    await waitForTurnEnd(client(), pagedConversation);
    const continued = await client().fetchAgentTimeline(pagedConversation, {
      direction: 'after',
      cursor,
      limit: 50,
    });
    const all = (await timelineTail(pagedConversation)).entries.map((entry) => entry.seqStart);

    expect(resumed.epoch).toBe(cursor.epoch);
    expect(resumed.reset).toBe(false);
    expect(resumed.entries).toEqual([]);
    expect(continued.reset).toBe(false);
    expect(continued.gap).toBe(false);
    expect(continued.entries.map((entry) => entry.seqStart)).toEqual(
      all.filter((seq) => seq > cursor.seq),
    );
    expect(JSON.stringify(continued.entries)).toContain('MARK_AFTER_RESTART');
  });
});
