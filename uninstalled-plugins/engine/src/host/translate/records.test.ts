import { readFileSync } from 'node:fs';
import { agentSchema, providerInfoSchema } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import { toChatItem, toToolDetail } from './chat-item.ts';
import {
  engineAgentSchema,
  engineProviderSchema,
  engineWorkspaceSchema,
  type EngineItem,
} from './engine-shapes.ts';
import {
  toAgent,
  toBackgroundWorkItem,
  toProviderInfo,
  toQueueState,
  toWorkspace,
} from './records.ts';

// 复核时从真实引擎（0.19.0）录下来的回复，路径换成了临时目录
const payloads: { agent: unknown; permission: unknown; provider: unknown } = JSON.parse(
  readFileSync(new URL('./fixtures/engine-payloads.json', import.meta.url), 'utf8'),
);
const ENGINE_NAME = /pa[s]eo/i;
const ignoreLog = () => undefined;

/** 引擎报的工作区在这个路径上时，我们给它的显示名。 */
function workspaceNameOf(workspaceDirectory: string): string {
  return toWorkspace({ id: 'wks_1', workspaceDirectory }, 'project').name;
}

describe('按白名单翻引擎的回复', () => {
  test('真实的对话快照翻成协议的对话，引擎自己的字段一个都不带', () => {
    const permission = engineAgentSchema.shape.pendingPermissions.element.parse(
      payloads.permission,
    );
    const engineAgent = {
      ...engineAgentSchema.parse(payloads.agent),
      pendingPermissions: [permission],
    };
    const agent = toAgent(engineAgent);
    expect(agentSchema.safeParse(agent).success).toBe(true);
    expect(agent).toMatchObject({
      workspaceId: 'wks_8aef0518040e51a8',
      status: 'running',
      pendingPermissions: [{ kind: 'tool', name: 'Bash', detail: { type: 'shell' } }],
    });
    expect(Object.keys(agent ?? {})).not.toContain('labels');
    expect(JSON.stringify(agent)).not.toMatch(ENGINE_NAME);
  });

  test('回合、用量、会话累计、后台任务的个数照翻；引擎没给的补成 null 或空', () => {
    const engineAgent = engineAgentSchema.parse(payloads.agent);
    expect(toAgent(engineAgent)).toMatchObject({
      activeTurn: { turnId: expect.any(String), startedAt: '2026-12-05T04:52:14.700Z' },
      usage: null,
      sessionMetrics: [],
      backgroundWork: null,
    });
    expect(toAgent({ ...engineAgent, activeTurn: undefined })?.activeTurn).toBeNull();
    const busy = engineAgentSchema.parse({
      ...engineAgent,
      activeTurn: { turnId: 'turn-7', startedAt: '2026-12-06T00:00:00.000Z', extra: 1 },
      lastUsage: { inputTokens: 1200, outputTokens: 80, totalCostUsd: 0.02, unknownField: 1 },
      sessionMetrics: [{ label: 'Cost', value: '$0.10', tone: 'warning' }],
      backgroundWork: { count: 2 },
    });
    const agent = toAgent(busy);
    expect(agentSchema.safeParse(agent).success).toBe(true);
    expect(agent).toMatchObject({
      activeTurn: { turnId: 'turn-7', startedAt: '2026-12-06T00:00:00.000Z' },
      usage: { inputTokens: 1200, outputTokens: 80, totalCostUsd: 0.02 },
      sessionMetrics: [{ label: 'Cost', value: '$0.10', tone: 'warning' }],
      backgroundWork: { count: 2, runningCount: 2 },
    });
    expect(JSON.stringify(agent)).not.toMatch(/extra|unknownField/);
    const partlyRunning = toAgent({ ...busy, backgroundWork: { count: 2, runningCount: 1 } });
    expect(partlyRunning?.backgroundWork).toEqual({ count: 2, runningCount: 1 });
  });

  test('支持哪几种撤回照引擎的三个开关翻；引擎没说的算不支持', () => {
    const engineAgent = engineAgentSchema.parse(payloads.agent);
    expect(toAgent(engineAgent)?.rewind).toEqual({ conversation: true, files: true, both: true });
    const conversationOnly = { ...engineAgent, capabilities: { supportsRewindConversation: true } };
    expect(toAgent(conversationOnly)?.rewind).toEqual({
      conversation: true,
      files: false,
      both: false,
    });
    expect(toAgent({ ...engineAgent, capabilities: undefined })?.rewind).toEqual({
      conversation: false,
      files: false,
      both: false,
    });
  });

  test('CLI 会话：正在跑的那份编号优先，没有再用存下来的；恢复命令按提供方的模板拼，没模板的、编号里有不放心的字的为 null；都没有时整项为 null（需求 0161）', () => {
    const engineAgent = engineAgentSchema.parse(payloads.agent);
    expect(toAgent({ ...engineAgent, persistence: null, runtimeInfo: undefined })?.cliSession).toBe(
      null,
    );
    const stored = { ...engineAgent, provider: 'claude', persistence: { sessionId: 'stored-1' } };
    expect(toAgent(stored)?.cliSession).toEqual({
      id: 'stored-1',
      resumeCommand: 'claude --resume stored-1',
    });
    const live = { ...stored, provider: 'codex', runtimeInfo: { sessionId: 'live-2' } };
    expect(toAgent(live)?.cliSession).toEqual({
      id: 'live-2',
      resumeCommand: 'codex resume live-2',
    });
    const unsafe = { ...stored, persistence: { sessionId: "a$&b'; rm -rf ~" } };
    expect(toAgent(unsafe)?.cliSession).toEqual({ id: "a$&b'; rm -rf ~", resumeCommand: null });
    const dotted = { ...stored, persistence: { sessionId: 'thread_1.2:3-x' } };
    expect(toAgent(dotted)?.cliSession?.resumeCommand).toBe('claude --resume thread_1.2:3-x');
    const unknownCli = { ...stored, provider: 'someone-else' };
    expect(toAgent(unknownCli)?.cliSession).toEqual({ id: 'stored-1', resumeCommand: null });
    const parsed = engineAgentSchema.parse({
      ...engineAgent,
      persistence: { provider: 'claude', sessionId: 'p-3', nativeHandle: 'secret-ish' },
    });
    expect(JSON.stringify(toAgent(parsed))).not.toContain('secret-ish');
  });

  test('后台任务：没给命令的补成 null；能停要引擎说能停、还给了凭据，凭据不往外送', () => {
    const item = { id: 'bg-1', kind: 'shell', description: null, startedAt: 'now' };
    expect(toBackgroundWorkItem(item)).toEqual({ ...item, command: null, canStop: false });
    expect(toBackgroundWorkItem({ ...item, canStop: true }).canStop).toBe(false);
    const stoppable = toBackgroundWorkItem({
      ...item,
      command: 'ls',
      canStop: true,
      stopToken: 's',
    });
    expect(stoppable).toEqual({ ...item, command: 'ls', canStop: true });
  });

  test('没有目录的对话（引擎的内部 agent）不翻', () => {
    const engineAgent = engineAgentSchema.parse(payloads.agent);
    expect(toAgent({ ...engineAgent, workspaceId: undefined })).toBeUndefined();
  });

  test('真实的提供方快照翻成协议的提供方，文档地址这类引擎的字段不带', () => {
    const provider = toProviderInfo(engineProviderSchema.parse(payloads.provider));
    expect(providerInfoSchema.safeParse(provider).success).toBe(true);
    expect(provider).toMatchObject({ id: 'claude', cli: 'claude', source: 'official' });
    expect(JSON.stringify(provider)).not.toMatch(ENGINE_NAME);
  });

  test('自己配的提供方：属于哪个 CLI 由调用方给，来源是 custom，带上说明', () => {
    const provider = toProviderInfo(
      { provider: 'my-glm', status: 'ready', source: 'custom', description: '走别家的服务' },
      'claude',
    );
    expect(provider).toMatchObject({
      id: 'my-glm',
      cli: 'claude',
      source: 'custom',
      description: '走别家的服务',
    });
  });

  test('旧版本和不能选的模型不列；没给的字段按协议补成 null 或空', () => {
    const provider = toProviderInfo({
      provider: 'codex',
      status: 'loading',
      models: [
        {
          id: 'a',
          label: 'A',
          thinkingOptions: [{ id: 'high', label: 'High' }],
          defaultThinkingOptionId: 'high',
        },
        { id: 'b', label: 'B', legacy: true },
        { id: 'c', label: 'C', isSelectable: false },
      ],
    });
    expect(provider).toEqual({
      id: 'codex',
      label: 'codex',
      cli: 'codex',
      source: 'official',
      description: null,
      status: 'loading',
      error: null,
      defaultModeId: null,
      modes: [],
      models: [
        {
          id: 'a',
          label: 'A',
          isDefault: false,
          thinkingOptions: [{ id: 'high', label: 'High' }],
          defaultThinkingOptionId: 'high',
        },
      ],
    });
  });

  test('排队按白名单重建，发送方不往外送', () => {
    const item = {
      id: 'q1',
      seq: 3,
      enqueuedAt: 'now',
      text: 't',
      held: true,
      state: 'queued',
      sender: { kind: 'user' },
    };
    expect(toQueueState(true, [item])).toEqual({
      held: true,
      items: [{ id: 'q1', enqueuedAt: 'now', text: 't', held: true, state: 'queued' }],
    });
  });

  test('排队项带的文件照引擎往外送（图片带 role image 的当图片）；我们的契约里没有的附件种类不送', () => {
    const stored = {
      id: 'upload_1',
      fileName: 'shot.png',
      mimeType: 'image/png',
      size: 2048,
      path: '/data/oa/engine/uploads/upload_1/shot.png',
    };
    const item = {
      id: 'q1',
      enqueuedAt: 'now',
      text: 't',
      held: false,
      state: 'queued',
      attachments: [
        { type: 'uploaded_file', role: 'image', ...stored },
        { type: 'uploaded_file', ...stored, id: 'upload_2', fileName: 'notes.md' },
        { type: 'github_pr', number: 1, title: 'x', url: 'https://example.com/pr/1' },
        { type: 'text', mimeType: 'text/plain', text: 'review notes' },
      ],
    };
    const [queued] = toQueueState(false, [item]).items;
    const common = { kind: 'uploadedFile', mimeType: 'image/png', size: 2048, path: stored.path };
    expect(queued?.attachments).toEqual([
      { ...common, role: 'image', id: 'upload_1', name: 'shot.png' },
      { ...common, role: 'file', id: 'upload_2', name: 'notes.md' },
    ]);
  });

  test('工作区只留 id、路径、名字，加上调用方算好的种类', () => {
    expect(toWorkspace({ id: 'wks_1', workspaceDirectory: '/tmp/project' }, 'project')).toEqual({
      id: 'wks_1',
      path: '/tmp/project',
      name: 'project',
      kind: 'project',
    });
  });

  test('工作区的名字就是目录名：引擎按分支推的名字、它自己写的标题都不用', () => {
    const fromEngine = engineWorkspaceSchema.parse({
      id: 'wks_1',
      workspaceDirectory: '/data/tester/project',
      name: '模型起的标题',
      title: '模型起的标题',
    });
    expect(toWorkspace(fromEngine, 'project').name).toBe('project');
  });

  test('目录名照引擎推名字的算法：反斜杠也当分隔符，结尾的分隔符不算，根目录用整条路径', () => {
    expect(workspaceNameOf('/data/tester/project/')).toBe('project');
    expect(workspaceNameOf('C:\\Users\\tester\\project')).toBe('project');
    expect(workspaceNameOf('C:\\')).toBe('C:');
    expect(workspaceNameOf('/')).toBe('/');
  });
});

describe('条目', () => {
  const row = { provider: 'claude', turnId: 't1', timestamp: 'now', seqStart: 4, seqEnd: 6 };

  test('引擎把回合失败记成「[System Error] 」开头的回复：翻成出错条目，去掉前缀，错误、退出码、诊断原样留着', () => {
    const failure =
      '[System Error] Claude stopped unexpectedly (exit code 137).\n\ncode: 137\n\nKilled: 9';
    const item = toChatItem(
      { ...row, turnId: undefined, item: { type: 'assistant_message', text: failure } },
      'ep',
      ignoreLog,
    );
    expect(item).toMatchObject({
      id: 'seq:4',
      kind: 'error',
      turnId: null,
      data: { message: 'Claude stopped unexpectedly (exit code 137).\n\ncode: 137\n\nKilled: 9' },
    });
  });

  test('只认没有回合号、以前缀开头的：模型自己的回复（带回合号）就算以前缀开头、中间带着这串、前缀后没空格，照旧是回复', () => {
    const replies = [
      { turnId: 't1', text: '[System Error] the model said this' },
      { turnId: undefined, text: 'quoted: [System Error] boom' },
      { turnId: undefined, text: '[System Error]boom' },
      { turnId: undefined, text: 'all good' },
    ];
    for (const { turnId, text } of replies) {
      const item = toChatItem(
        { ...row, turnId, item: { type: 'assistant_message', text } },
        'ep',
        ignoreLog,
      );
      expect(item).toMatchObject({ kind: 'message.assistant', data: { text } });
    }
  });

  test('工具调用按细节的种类定条目类型；认不出的细节落到 tool.unknown', () => {
    const shell = toChatItem(
      {
        ...row,
        item: {
          type: 'tool_call',
          callId: 'c',
          name: 'Bash',
          status: 'failed',
          error: { why: 'x' },
          detail: { type: 'shell', command: 'ls' },
        },
      },
      'ep',
      ignoreLog,
    );
    expect(shell).toMatchObject({
      id: 'seq:4',
      kind: 'tool.shell',
      data: { error: { why: 'x' } },
      position: { seqStart: 4, seqEnd: 6 },
    });
    const odd = toChatItem(
      {
        ...row,
        item: {
          type: 'tool_call',
          callId: 'c',
          name: 'X',
          status: 'running',
          error: undefined,
          detail: { type: 'hologram' },
        },
      },
      'ep',
      ignoreLog,
    );
    expect(odd).toMatchObject({
      kind: 'tool.unknown',
      data: { error: null, detail: { type: 'unknown' } },
    });
    expect(toToolDetail({ type: 'plan', text: 'p' })).toEqual({ type: 'plan', text: 'p' });
  });

  test('每一类引擎条目都翻成对应的类型', () => {
    const kinds: EngineItem[] = [
      { type: 'user_message', text: 'u', messageId: 'srv', clientMessageId: 'm-1' },
      { type: 'assistant_message', text: 'a' },
      { type: 'reasoning', text: 'r' },
      { type: 'todo', items: [{ text: 't', completed: false }] },
      { type: 'error', message: 'e' },
      { type: 'notification', level: 'info', message: 'n' },
      { type: 'compaction', status: 'completed', trigger: 'auto', preTokens: 10.4 },
      {
        type: 'provider_switch',
        fromProvider: 'claude',
        toProvider: 'codex',
        context: { includedItems: 1, truncated: false, charCount: 2, budgetChars: 3 },
      },
    ];
    const items = kinds.map((item) => toChatItem({ ...row, item }, 'ep', ignoreLog));
    expect(items.map((item) => item?.kind)).toEqual([
      'message.user',
      'message.assistant',
      'reasoning',
      'todo',
      'error',
      'notification',
      'compaction',
      'providerSwitch',
    ]);
    expect(items[0]?.data).toEqual({ text: 'u', messageId: 'm-1' });
    expect(items[6]?.data).toEqual({ status: 'completed', trigger: 'auto', preTokens: 10 });
    expect(items[7]?.data).toMatchObject({ fromModel: null, toModel: null });
  });

  test('自己发的消息带着引擎记下的图片（名字是它存的文件名）；没有图片时不带 images', () => {
    const image = {
      id: 'upload_1',
      fileName: 'shot.png',
      mimeType: 'image/png',
      size: 2048,
      path: '/data/oa/engine/uploads/upload_1/shot.png',
    };
    const withImage = toChatItem(
      { ...row, item: { type: 'user_message', text: '', messageId: 'srv', images: [image] } },
      'ep',
      ignoreLog,
    );
    expect(withImage?.data).toEqual({
      text: '',
      messageId: 'srv',
      images: [
        {
          id: 'upload_1',
          name: 'shot.png',
          mimeType: 'image/png',
          size: 2048,
          path: '/data/oa/engine/uploads/upload_1/shot.png',
        },
      ],
    });
    const empty = toChatItem(
      { ...row, item: { type: 'user_message', text: 'u', images: [] } },
      'ep',
      ignoreLog,
    );
    expect(empty?.data).toEqual({ text: 'u', messageId: null });
  });

  test('引擎插件贡献的条目不往外送', () => {
    expect(
      toChatItem({ ...row, item: { type: 'plugin', id: 'p', pluginId: 'x' } }, 'ep', ignoreLog),
    ).toBeUndefined();
  });
});
