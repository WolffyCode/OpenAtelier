import { randomUUID } from 'node:crypto';
import { mkdir, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  isServiceOnline,
  agentIdSchema,
  agentsContract,
  hostContract,
  workspacesContract,
  type Agent,
  type AgentId,
  type HostId,
  type HostStatus,
  type Workspace,
} from '@openatelier/sdk';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { startHeadlessClient, type HeadlessClient } from '../headless-client.ts';
import { fakeAgent } from './fake-agent.ts';
import { startFakeAgentsHost, type FakeAgentsHost } from './fake-agents-host.ts';
import { waitUntil } from './waiting.ts';

// 起 host 进程、等它打 READY 要几秒
const PROCESS_TEST_TIMEOUT_MS = 30_000;
const WAIT_TIMEOUT_MS = 10_000;

let fake: FakeAgentsHost;
let client: HeadlessClient;
let hostId: HostId;

beforeAll(async () => {
  fake = await startFakeAgentsHost();
  client = startHeadlessClient({ endpoints: [{ address: fake.url, credential: fake.credential }] });
  hostId = await client.hosts.whenOnline(fake.url);
}, PROCESS_TEST_TIMEOUT_MS);

afterAll(async () => {
  await client?.close();
  await fake?.stop();
});

beforeEach(async () => {
  await fake.control.clearCalls();
});

function newAgentId(): AgentId {
  return agentIdSchema.parse(randomUUID());
}

function agents() {
  return client.hosts.proxy(agentsContract);
}

function workspaces() {
  return client.hosts.proxy(workspacesContract);
}

/** 订对话列表，按 id 记下现在看得到的那些；开场换掉整份，增量逐条改。 */
function watchAgentList(shouldIncludeArchived: boolean): Map<AgentId, Agent> {
  const seen = new Map<AgentId, Agent>();
  agents().watch(
    'list',
    { hostId, filter: { includeArchived: shouldIncludeArchived } },
    {
      onOpening: ({ data }) => {
        seen.clear();
        for (const agent of data.items) {
          seen.set(agent.id, agent);
        }
      },
      onEvent: (event) => {
        if (event.kind === 'upsert') {
          seen.set(event.agent.id, event.agent);
          return;
        }
        seen.delete(event.agentId);
      },
    },
  );
  return seen;
}

function waitFor(isDone: () => boolean, description: string): Promise<true> {
  return waitUntil(async () => (isDone() ? true : undefined), description, WAIT_TIMEOUT_MS);
}

/** 在假 host 的用户目录下建一个目录并按路径打开。 */
async function openedWorkspace(name: string): Promise<Workspace> {
  const path = join(fake.userHome, name);
  await mkdir(path, { recursive: true });
  return workspaces().call('open', { hostId, path });
}

describe('假 host：起和服务状态', () => {
  test('起来以后对话、目录服务都可用；把对话服务标成启动中，客户端经 host.status 看到，标回可用又恢复', async () => {
    const statuses: HostStatus[] = [];
    client.hosts.proxy(hostContract).watch(
      'status',
      { hostId },
      {
        onOpening: ({ data }) => statuses.push(data),
        onEvent: (status) => statuses.push(status),
      },
    );
    await waitFor(() => statuses.length > 0, '拿到 host.status 的开场');
    expect(statuses.at(-1)?.services['agents']).toMatchObject({ state: 'online' });
    expect(statuses.at(-1)?.services['workspaces']).toMatchObject({ state: 'online' });
    await fake.control.setServiceStatus('agents', { state: 'starting' });
    await waitFor(
      () => statuses.at(-1)?.services['agents']?.state === 'starting',
      '对话服务变成启动中',
    );
    await expect(agents().call('listProviders', { hostId })).rejects.toMatchObject({
      code: 'UNAVAILABLE',
    });
    await fake.control.setServiceStatus('agents', { state: 'online' });
    await waitFor(() => isServiceOnline(statuses.at(-1)?.services['agents']), '对话服务恢复');
  });
});

describe('假 host：对话服务', () => {
  test('列表：开场是整份；摆进、改、删推给订阅方；默认不列已归档的，归档后只留在带归档的那份里', async () => {
    const workspace = await openedWorkspace('list-repo');
    const existing = fakeAgent({
      id: newAgentId(),
      workspaceId: workspace.id,
      cwd: workspace.path,
    });
    await fake.control.putAgent(existing);
    const active = watchAgentList(false);
    const all = watchAgentList(true);
    await waitFor(() => active.has(existing.id) && all.has(existing.id), '开场里有摆进去的对话');

    const added = fakeAgent({ id: newAgentId(), workspaceId: workspace.id, cwd: workspace.path });
    await fake.control.putAgent(added);
    await fake.control.patchAgent(added.id, { status: 'running', title: '登录页' });
    await waitFor(() => active.get(added.id)?.title === '登录页', '改了的字段推到');
    expect(active.get(added.id)?.status).toBe('running');

    const { archivedAt } = await agents().call('archive', { hostId, agentId: added.id });
    await waitFor(() => !active.has(added.id), '归档后从默认的那份里拿掉');
    await waitFor(() => all.get(added.id)?.archivedAt === archivedAt, '带归档的那份里还在');
    expect(all.get(added.id)?.status).toBe('idle');

    await fake.control.removeAgent(existing.id);
    await waitFor(() => !active.has(existing.id) && !all.has(existing.id), '删掉的两份都拿掉');
  });

  test('get：有就回这个对话，没有回 NOT_FOUND；改不存在的对话也回 NOT_FOUND', async () => {
    const workspace = await openedWorkspace('get-repo');
    const agent = fakeAgent({ id: newAgentId(), workspaceId: workspace.id, cwd: workspace.path });
    await fake.control.putAgent(agent);
    await expect(agents().call('get', { hostId, agentId: agent.id })).resolves.toEqual(agent);
    const missing = newAgentId();
    await expect(agents().call('get', { hostId, agentId: missing })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await expect(fake.control.patchAgent(missing, { title: 'x' })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  test('create：建出运行中、没有标题的对话并推给列表；同一个 agentId 重放回同一个；目录不存在回 NOT_FOUND', async () => {
    const workspace = await openedWorkspace('create-repo');
    const active = watchAgentList(false);
    const agentId = newAgentId();
    const input = {
      hostId,
      agentId,
      workspaceId: workspace.id,
      provider: 'claude',
      message: { messageId: randomUUID(), text: '你好' },
    };
    const created = await agents().call('create', input);
    expect(created).toMatchObject({
      id: agentId,
      workspaceId: workspace.id,
      cwd: workspace.path,
      status: 'running',
      title: null,
    });
    expect(created.lastUserMessageAt).not.toBeNull();
    await waitFor(() => active.has(agentId), '新对话推给列表');
    await expect(agents().call('create', input)).resolves.toEqual(created);
    const missingWorkspace = { ...input, agentId: newAgentId(), workspaceId: 'fake-workspace-404' };
    await expect(agents().call('create', missingWorkspace)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  test('create 不给目录：建在这个对话的私有目录里，目录的 kind 是 private；重放只有一个；普通目录是 project（需求 0033）', async () => {
    const agentId = newAgentId();
    const input = {
      hostId,
      agentId,
      provider: 'claude',
      message: { messageId: randomUUID(), text: '不放项目' },
    };
    const created = await agents().call('create', input);
    expect(created.cwd.endsWith(`/private/${agentId}`)).toBe(true);
    const privateWorkspace = await workspaces().call('open', { hostId, path: created.cwd });
    expect(privateWorkspace).toMatchObject({ id: created.workspaceId, kind: 'private' });
    await expect(agents().call('create', input)).resolves.toEqual(created);
    expect((await openedWorkspace('project-repo')).kind).toBe('project');
  });

  test('改名、恢复归档、改设置、清未读、重开照引擎插件的规则改对话；排队的撤回、提前都回 NOT_FOUND（需求 0033）', async () => {
    const workspace = await openedWorkspace('settings-repo');
    const agent = fakeAgent({
      id: newAgentId(),
      workspaceId: workspace.id,
      cwd: workspace.path,
      requiresAttention: true,
      attentionReason: 'finished',
      attentionTimestamp: new Date().toISOString(),
    });
    await fake.control.putAgent(agent);
    const ref = { hostId, agentId: agent.id };
    await agents().call('rename', { ...ref, title: '新标题' });
    await agents().call('clearAttention', ref);
    expect(await agents().call('get', ref)).toMatchObject({
      title: '新标题',
      requiresAttention: false,
    });
    await expect(
      agents().call('applyConfig', { ...ref, expectedProvider: 'codex', model: 'm' }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(
      agents().call('applyConfig', {
        ...ref,
        expectedProvider: 'claude',
        model: 'm',
        modeId: 'plan',
      }),
    ).resolves.toMatchObject({ model: 'm', currentModeId: 'plan' });
    await expect(agents().call('unarchive', ref)).resolves.toMatchObject({ archivedAt: null });
    await agents().call('archive', ref);
    await expect(agents().call('unarchive', ref)).resolves.toMatchObject({ archivedAt: null });
    await agents().call('archive', ref);
    await expect(agents().call('reload', ref)).resolves.toMatchObject({ archivedAt: null });
    const queued = { ...ref, messageId: 'queued-1' };
    await expect(agents().call('withdrawQueued', queued)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await expect(
      agents().call('promoteQueued', { ...queued, activeTurnBehavior: 'steer' }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  test('cancel：运行中的变回空闲并推出去，不在跑的不变；没有这个对话回 NOT_FOUND', async () => {
    const workspace = await openedWorkspace('cancel-repo');
    const running = fakeAgent({
      id: newAgentId(),
      workspaceId: workspace.id,
      cwd: workspace.path,
      status: 'running',
    });
    await fake.control.putAgent(running);
    const active = watchAgentList(false);
    await agents().call('cancel', { hostId, agentId: running.id });
    await waitFor(() => active.get(running.id)?.status === 'idle', '停掉以后变空闲');
    await expect(agents().call('cancel', { hostId, agentId: running.id })).resolves.toEqual({});
    await expect(agents().call('cancel', { hostId, agentId: newAgentId() })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  test('respond：把那一条待处理请求从对话上去掉', async () => {
    const workspace = await openedWorkspace('respond-repo');
    const request = { id: 'request-1', provider: 'claude', name: 'Bash', kind: 'tool' as const };
    const agent = fakeAgent({
      id: newAgentId(),
      workspaceId: workspace.id,
      cwd: workspace.path,
      pendingPermissions: [request, { ...request, id: 'request-2' }],
    });
    await fake.control.putAgent(agent);
    await agents().call('respond', {
      hostId,
      agentId: agent.id,
      requestId: 'request-1',
      response: { behavior: 'allow' },
    });
    const updated = await agents().call('get', { hostId, agentId: agent.id });
    expect(updated.pendingPermissions.map(({ id }) => id)).toEqual(['request-2']);
  });

  test('其余方法和话题给出合乎契约的最简结果', async () => {
    const workspace = await openedWorkspace('rest-repo');
    const agent = fakeAgent({ id: newAgentId(), workspaceId: workspace.id, cwd: workspace.path });
    await fake.control.putAgent(agent);
    const message = { messageId: randomUUID(), text: '再来' };
    const ref = { hostId, agentId: agent.id };
    await expect(
      agents().call('send', { ...ref, message, activeTurnBehavior: 'queue' }),
    ).resolves.toEqual({ deliveryStatus: 'sent' });
    await expect(
      agents().call('send', { ...ref, message, activeTurnBehavior: 'queue' }),
    ).resolves.toMatchObject({ deliveryStatus: 'queued' });
    await expect(
      agents().call('switchProvider', { ...ref, provider: 'codex', message }),
    ).resolves.toMatchObject({ deliveryStatus: 'switched', agent: { provider: 'codex' } });
    await expect(
      agents().call('fetchTimeline', { ...ref, direction: 'tail' }),
    ).resolves.toMatchObject({ items: [], hasOlder: false });
    const timeline = await new Promise((resolve) => {
      agents().watch('timeline', ref, {
        onOpening: ({ data }) => resolve(data),
        onEvent: () => undefined,
      });
    });
    expect(timeline).toMatchObject({ items: [], hasOlder: false });
    const queue = await new Promise((resolve) => {
      agents().watch('queue', ref, {
        onOpening: ({ data }) => resolve(data),
        onEvent: () => undefined,
      });
    });
    expect(queue).toEqual({ held: false, items: [] });
    const { providers } = await agents().call('listProviders', { hostId });
    expect(providers.map(({ id, status }) => ({ id, status }))).toEqual([
      { id: 'claude', status: 'ready' },
    ]);
  });

  test('后台任务：测试摆的那一份推给订阅方，对话上的个数跟着变；停一件照引擎插件的规则（需求 0051）', async () => {
    const workspace = await openedWorkspace('background-repo');
    const agent = fakeAgent({ id: newAgentId(), workspaceId: workspace.id, cwd: workspace.path });
    await fake.control.putAgent(agent);
    const ref = { hostId, agentId: agent.id };
    const job = {
      id: 'bg-1',
      kind: 'shell',
      description: null,
      command: 'pnpm dev',
      startedAt: '2026-12-06T00:00:00.000Z',
      canStop: true,
    };
    const states: unknown[] = [];
    agents().watch('backgroundWork', ref, {
      onOpening: ({ data }) => states.push(data),
      onEvent: (data) => states.push(data),
    });
    await waitFor(() => states.length === 1, '后台任务的开场');
    const items = [job, { ...job, id: 'bg-2', canStop: false }];
    await fake.control.setBackgroundWork(agent.id, items);
    await waitFor(() => states.length === 2, '摆上去的那一份');
    expect(states).toEqual([{ items: [] }, { items }]);
    await expect(agents().call('get', ref)).resolves.toMatchObject({
      backgroundWork: { count: 2, runningCount: 2 },
    });
    const stop = (itemId: string) => agents().call('stopBackgroundWork', { ...ref, itemId });
    await expect(stop('bg-9')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(stop('bg-2')).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(stop('bg-1')).resolves.toEqual({});
    await waitFor(() => states.length === 3, '停掉以后的那一份');
    expect(states.at(-1)).toEqual({ items: [items[1]] });
    await fake.control.setBackgroundWork(agent.id, []);
    await expect(agents().call('get', ref)).resolves.toMatchObject({
      backgroundWork: { count: 0, runningCount: 0 },
    });
  });

  test('列命令：对话和草稿都回同一份假命令；没有这个对话、这个目录回 NOT_FOUND，归档的回 CONFLICT（需求 0056）', async () => {
    const workspace = await openedWorkspace('commands-repo');
    const agent = fakeAgent({ id: newAgentId(), workspaceId: workspace.id, cwd: workspace.path });
    await fake.control.putAgent(agent);
    const ref = { hostId, agentId: agent.id };
    const draft = { hostId, provider: 'claude' };
    const { commands } = await agents().call('listCommands', ref);
    expect(commands.map((command) => command.kind).toSorted()).toEqual(['command', 'skill']);
    await expect(agents().call('listDraftCommands', draft)).resolves.toEqual({ commands });
    await expect(
      agents().call('listDraftCommands', { ...draft, workspaceId: 'fake-workspace-404' }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(
      agents().call('listCommands', { hostId, agentId: newAgentId() }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await agents().call('archive', ref);
    await expect(agents().call('listCommands', ref)).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  test('撤回：这个对话支持的那一种回 {} 并记下调用，不支持的回 CONFLICT（unsupported），没有这个对话回 NOT_FOUND（需求 0055）', async () => {
    const workspace = await openedWorkspace('rewind-repo');
    const agent = fakeAgent({
      id: newAgentId(),
      workspaceId: workspace.id,
      cwd: workspace.path,
      rewind: { conversation: true, files: false, both: false },
    });
    await fake.control.putAgent(agent);
    await fake.control.clearCalls();
    const target = { hostId, agentId: agent.id, messageId: 'm-1' };
    await expect(agents().call('rewind', { ...target, mode: 'conversation' })).resolves.toEqual({});
    await expect(agents().call('rewind', { ...target, mode: 'files' })).rejects.toMatchObject({
      code: 'CONFLICT',
      details: { reason: 'unsupported' },
    });
    await expect(
      agents().call('rewind', { ...target, agentId: newAgentId(), mode: 'conversation' }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    const calls = await fake.control.calls();
    expect(calls[0]).toEqual({
      service: 'agents',
      method: 'rewind',
      input: { agentId: agent.id, messageId: 'm-1', mode: 'conversation' },
    });
  });

  test('子 agent：测试摆的那一份推给订阅方（新增、变化、离开）；它的过程是空的；没有这个子 agent 回 NOT_FOUND（需求 0057）', async () => {
    const workspace = await openedWorkspace('subagent-repo');
    const agent = fakeAgent({ id: newAgentId(), workspaceId: workspace.id, cwd: workspace.path });
    await fake.control.putAgent(agent);
    const ref = { hostId, agentId: agent.id };
    const subagent = {
      id: 'sub-1',
      parentSubagentId: null,
      provider: 'claude',
      title: 'general-purpose',
      description: '查一下',
      subtitle: null,
      status: 'running' as const,
      createdAt: '2026-12-06T00:00:00.000Z',
      updatedAt: '2026-12-06T00:00:00.000Z',
      toolCallId: 'sub-1',
    };
    const seen: unknown[] = [];
    agents().watch('subagents', ref, {
      onOpening: ({ data }) => seen.push(data),
      onEvent: (event) => seen.push(event),
    });
    await waitFor(() => seen.length === 1, '子 agent 的开场');
    await fake.control.setSubagents(agent.id, [subagent]);
    await fake.control.setSubagents(agent.id, [{ ...subagent, status: 'completed' }]);
    await fake.control.setSubagents(agent.id, []);
    await waitFor(() => seen.length === 4, '三次变化');
    expect(seen).toEqual([
      { items: [] },
      { kind: 'upsert', subagent },
      { kind: 'upsert', subagent: { ...subagent, status: 'completed' } },
      { kind: 'remove', subagentId: 'sub-1' },
    ]);
    await fake.control.setSubagents(agent.id, [subagent]);
    const sub = { ...ref, subagentId: 'sub-1' };
    await expect(
      agents().call('fetchSubagentTimeline', { ...sub, direction: 'tail' }),
    ).resolves.toMatchObject({ items: [], hasOlder: false });
    await expect(
      agents().call('fetchSubagentTimeline', { ...ref, subagentId: 'sub-9', direction: 'tail' }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  test('调用记录：按先后记下服务、方法、入参；能清空', async () => {
    const workspace = await openedWorkspace('calls-repo');
    const agent = fakeAgent({ id: newAgentId(), workspaceId: workspace.id, cwd: workspace.path });
    await fake.control.putAgent(agent);
    await agents().call('cancel', { hostId, agentId: agent.id });
    const calls = await fake.control.calls();
    expect(calls).toEqual([
      // 记下的是传进去的路径，目录里存的是解析过符号链接的
      { service: 'workspaces', method: 'open', input: { path: join(fake.userHome, 'calls-repo') } },
      { service: 'agents', method: 'cancel', input: { agentId: agent.id } },
    ]);
    await fake.control.clearCalls();
    await expect(fake.control.calls()).resolves.toEqual([]);
  });
});

describe('假 host：共享对话数据发草稿', () => {
  test('草稿不选目录也能发：建在私有目录里，回来的对话就是这个草稿的 id（需求 0041）', async () => {
    const lease = client.conversations.createDraft({ hostId });
    const { key } = lease;
    try {
      client.conversations.setDraft(key, { text: '不放项目', choice: { provider: 'claude' } });
      await expect(client.conversations.send(key, { activeTurnBehavior: 'queue' })).resolves.toBe(
        'created',
      );
      const agent = client.conversations.get(key)?.agent;
      expect(agent?.id).toBe(key.agentId);
      expect(agent?.cwd.endsWith(`/private/${key.agentId}`)).toBe(true);
      const workspace = await workspaces().call('open', { hostId, path: agent?.cwd ?? '' });
      expect(workspace.kind).toBe('private');
    } finally {
      lease.release();
    }
  });
});

describe('假 host：分叉（需求 0059）', () => {
  test('从一个对话分叉：新草稿跟原对话同一个目录、同一个 CLI，第一条消息带着那段历史交给 host', async () => {
    const workspace = await openedWorkspace('fork-repo');
    const source = fakeAgent({
      id: newAgentId(),
      workspaceId: workspace.id,
      cwd: workspace.path,
      model: 'opus',
    });
    await fake.control.putAgent(source);
    const sourceKey = { hostId, agentId: source.id };
    const sourceLease = client.conversations.acquire(sourceKey, { isFull: false });
    await waitFor(() => client.conversations.get(sourceKey)?.agent !== null, '原对话拿到了');
    const draft = await client.conversations.fork(sourceKey, undefined);
    try {
      const forked = client.conversations.get(draft.key)?.draft;
      expect(forked).toMatchObject({
        workspaceId: workspace.id,
        choice: { provider: 'claude', model: 'opus' },
        attachments: [{ kind: 'chatHistory', sourceAgentId: source.id }],
      });
      await fake.control.clearCalls();
      client.conversations.setDraft(draft.key, { text: '换个方向' });
      await expect(
        client.conversations.send(draft.key, { activeTurnBehavior: 'queue' }),
      ).resolves.toBe('created');
      const calls = await fake.control.calls();
      expect(calls.find((call) => call.method === 'create')?.input).toMatchObject({
        message: { text: '换个方向', attachments: forked?.attachments },
      });
    } finally {
      draft.release();
      sourceLease.release();
    }
  });
});

describe('假 host：附件（需求 0064）', () => {
  test('交文件：粘贴的图片按类型当图片，按路径交的当文件；只有附件也能发，附件随消息交给 host', async () => {
    const workspace = await openedWorkspace('attach-repo');
    const draft = client.conversations.createDraft({
      hostId,
      workspaceId: workspace.id,
      choice: { provider: 'claude', model: null, thinkingOptionId: null, modeId: null },
    });
    try {
      const png = Buffer.from([1, 2, 3]).toString('base64');
      await client.conversations.attach(draft.key, [
        { kind: 'data', name: 'paste.png', mimeType: 'image/png', data: png },
        { kind: 'path', path: join(workspace.path, 'notes.md') },
      ]);
      const attachments = client.conversations.get(draft.key)?.draft.attachments;
      const pastedPath = attachments?.[0]?.kind === 'uploadedFile' ? attachments[0].path : '';
      await expect(agents().call('readUpload', { hostId, path: pastedPath })).resolves.toEqual({
        data: png,
        mimeType: 'image/png',
      });
      await expect(
        agents().call('readUpload', { hostId, path: '/fake-host/uploads/none.png' }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
      expect(attachments).toMatchObject([
        { kind: 'uploadedFile', role: 'image', name: 'paste.png', size: 3 },
        { kind: 'uploadedFile', role: 'file', name: 'notes.md' },
      ]);
      await fake.control.clearCalls();
      await expect(
        client.conversations.send(draft.key, { activeTurnBehavior: 'queue' }),
      ).resolves.toBe('created');
      const calls = await fake.control.calls();
      expect(calls.find((call) => call.method === 'create')?.input).toMatchObject({
        message: { text: '', attachments },
      });
    } finally {
      draft.release();
    }
  });
});

describe('假 host：目录服务', () => {
  test('open：解析符号链接后同一个路径只有一个目录，显示名是最后一段；新目录推给列表，带 ids 只列这几个', async () => {
    const seen = new Map<string, Workspace>();
    workspaces().watch(
      'list',
      { hostId },
      {
        onOpening: ({ data }) => data.items.forEach((item) => seen.set(item.id, item)),
        onEvent: (event) => {
          if (event.kind === 'upsert') {
            seen.set(event.workspace.id, event.workspace);
          }
        },
      },
    );
    const workspace = await openedWorkspace('open-repo');
    expect(workspace.name).toBe('open-repo');
    const link = join(fake.userHome, 'open-link');
    await symlink(workspace.path, link);
    await expect(workspaces().call('open', { hostId, path: link })).resolves.toEqual(workspace);
    await waitFor(() => seen.has(workspace.id), '新目录推给列表');

    const other = await openedWorkspace('open-other');
    const onlyOther = await new Promise<Workspace[]>((resolve) => {
      workspaces().watch(
        'list',
        { hostId, ids: [other.id] },
        { onOpening: ({ data }) => resolve(data.items), onEvent: () => undefined },
      );
    });
    expect(onlyOther).toEqual([other]);
  });

  test('searchFiles：在目录里按名字找，路径相对这个目录；没写字给第一层；没有这个目录回 NOT_FOUND（需求 0056）', async () => {
    const workspace = await openedWorkspace('search-repo');
    await mkdir(join(workspace.path, 'src'));
    await writeFile(join(workspace.path, 'src', 'App.tsx'), '');
    await writeFile(join(workspace.path, 'readme.md'), '');
    const ref = { hostId, workspaceId: workspace.id };
    await expect(workspaces().call('searchFiles', { ...ref, query: '' })).resolves.toEqual({
      items: [
        { path: 'readme.md', kind: 'file' },
        { path: 'src', kind: 'dir' },
      ],
    });
    await expect(workspaces().call('searchFiles', { ...ref, query: 'app' })).resolves.toEqual({
      items: [{ path: 'src/App.tsx', kind: 'file' }],
    });
    const limited = await workspaces().call('searchFiles', { ...ref, query: '', limit: 1 });
    expect(limited.items).toHaveLength(1);
    await expect(
      workspaces().call('searchFiles', { hostId, workspaceId: 'fake-workspace-404', query: '' }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  test('open：路径不存在、不是目录回 NOT_FOUND', async () => {
    const file = join(fake.userHome, 'not-a-folder.txt');
    await writeFile(file, '');
    for (const path of [join(fake.userHome, 'missing'), file]) {
      await expect(workspaces().call('open', { hostId, path })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      });
    }
  });
});

describe('假 host：连不上和连回来', () => {
  test('掐断以后经转发连着的客户端断开、等着重连，控制照常能用；恢复以后自己连回来，数据都在', async () => {
    const watcher = startHeadlessClient({
      endpoints: [{ address: fake.url, credential: fake.credential }],
    });
    try {
      await watcher.hosts.whenOnline(fake.url);
      const workspace = await openedWorkspace('cut-repo');
      const agent = fakeAgent({ id: newAgentId(), workspaceId: workspace.id, cwd: workspace.path });
      fake.cut();
      await waitFor(() => watcher.hosts.byAddress(fake.url)?.state === 'offline', '断开、等重连');
      expect(watcher.hosts.byAddress(fake.url)?.nextRetryAt).not.toBeNull();
      await fake.control.putAgent(agent);
      fake.restore();
      watcher.hosts.retryNow(fake.url);
      await waitFor(() => watcher.hosts.byAddress(fake.url)?.state === 'online', '自己连回来');
      const proxy = watcher.hosts.proxy(agentsContract);
      await expect(proxy.call('get', { hostId, agentId: agent.id })).resolves.toEqual(agent);
    } finally {
      await watcher.close();
    }
  });
});
