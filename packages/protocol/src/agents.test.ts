import { describe, expect, test } from 'vitest';
import type { z } from 'zod';
import { agentsContract } from './agents.ts';
import { attachmentRoleOf } from './agents/agent.ts';
import { chatItemSchema } from './agents/chat-item.ts';
import { hostContract } from './host.ts';
import { workspacesContract } from './workspaces.ts';

const AGENT_ID = '0b9f3a52-6c1e-4f43-9d0a-3f6c2a1b7e90';
const OTHER_AGENT_ID = '5d2c8e11-0a47-4b6e-8f3d-9c1b2a3e4f50';
const message = { messageId: 'm-1', text: '你好' };
const chatHistory = {
  kind: 'chatHistory',
  title: 'Chat history',
  text: '<chat-history-summary>……</chat-history-summary>',
  itemCount: 4,
  sourceAgentId: '5d2c8e11-0a47-4b6e-8f3d-9c1b2a3e4f50',
};
const storedImage = {
  id: 'upload_1',
  name: 'shot.png',
  mimeType: 'image/png',
  size: 2048,
  path: '/data/oa/engine/uploads/upload_1/shot.png',
};
const uploadedImage = { kind: 'uploadedFile', role: 'image', ...storedImage };
const uploadedFile = {
  kind: 'uploadedFile',
  role: 'file',
  id: 'upload_2',
  name: 'notes.md',
  mimeType: 'text/markdown',
  size: 12,
  path: '/data/oa/engine/uploads/upload_2/notes.md',
};
const position = { epoch: 'ep', seqStart: 3, seqEnd: 5 };
const itemBase = { provider: 'claude', turnId: 't1', at: '2026-12-04T10:00:00.000Z', position };

const permission = {
  id: 'perm-1',
  provider: 'claude',
  name: 'Bash',
  kind: 'tool',
  input: { command: 'ls' },
  detail: { type: 'shell', command: 'ls' },
  actions: [{ id: 'allow', label: '允许', behavior: 'allow', variant: 'primary' }],
};

const agent = {
  id: AGENT_ID,
  workspaceId: 'wks_1',
  cwd: '/tmp/project',
  provider: 'claude',
  model: null,
  thinkingOptionId: null,
  currentModeId: 'default',
  availableModes: [{ id: 'default', label: 'Always Ask' }],
  status: 'running',
  title: null,
  createdAt: '2026-12-04T10:00:00.000Z',
  updatedAt: '2026-12-04T10:00:01.000Z',
  lastUserMessageAt: '2026-12-04T10:00:00.000Z',
  archivedAt: null,
  requiresAttention: false,
  attentionReason: null,
  attentionTimestamp: null,
  pendingPermissions: [permission],
  lastError: null,
  activeTurn: { turnId: 't1', startedAt: '2026-12-04T10:00:00.000Z' },
  usage: { inputTokens: 1200, outputTokens: 80, contextWindowMaxTokens: 200000 },
  sessionMetrics: [{ label: 'Cost', value: '$0.12', tone: 'warning' }],
  backgroundWork: { count: 2, runningCount: 1 },
  rewind: { conversation: true, files: true, both: false },
  cliSession: { id: 'cli-session-1', resumeCommand: 'claude --resume cli-session-1' },
};

const idleAgent = {
  ...agent,
  status: 'idle',
  activeTurn: null,
  usage: null,
  sessionMetrics: [],
  backgroundWork: null,
};

const turnMetrics = [
  { label: 'Elapsed', value: '4s' },
  { label: 'Tokens', value: '1.2k in · 80 out', tone: 'default' },
];

const subagent = {
  id: 'sub-1',
  parentSubagentId: null,
  provider: 'claude',
  title: '查登录页',
  description: '找出闪烁的原因',
  subtitle: 'general-purpose',
  status: 'running',
  createdAt: '2026-12-04T10:00:00.000Z',
  updatedAt: '2026-12-04T10:00:05.000Z',
  toolCallId: 'call-1',
};

const backgroundWork = {
  items: [
    {
      id: 'bg-1',
      kind: 'shell',
      description: '起开发服务',
      command: 'pnpm dev',
      startedAt: '2026-12-04T10:00:00.000Z',
      canStop: true,
    },
    {
      id: 'bg-2',
      kind: 'monitor',
      description: null,
      command: null,
      startedAt: '2026-12-04T10:00:02.000Z',
      canStop: false,
    },
  ],
};

const page = {
  epoch: 'ep',
  items: [{ ...itemBase, id: 'seq:3', kind: 'message.assistant', data: { text: '好的' } }],
  start: { epoch: 'ep', seq: 3 },
  end: { epoch: 'ep', seq: 5 },
  hasOlder: false,
  hasNewer: false,
  reset: false,
};

const queue = {
  held: true,
  items: [
    {
      id: 'q1',
      enqueuedAt: '2026-12-04T10:00:00.000Z',
      text: '接着来',
      held: true,
      state: 'queued',
      providerSwitch: { provider: 'codex', model: null },
    },
  ],
};

interface Sample {
  readonly schema: z.ZodType;
  readonly valid: readonly unknown[];
  readonly invalid: readonly unknown[];
}

const { methods, topics } = agentsContract;

// 每个方法的入参、出参，每个话题的参数、开场、增量：至少一个合法、一个不合法
const samples: Record<string, Sample> = {
  'get 的入参': {
    schema: methods.get.input,
    valid: [{ agentId: AGENT_ID }],
    invalid: [{ agentId: 'not-a-uuid' }],
  },
  'get 的出参': {
    schema: methods.get.output,
    valid: [
      agent,
      idleAgent,
      { ...idleAgent, cliSession: null },
      { ...agent, cliSession: { id: 'x', resumeCommand: null } },
    ],
    invalid: [
      { ...agent, status: 'paused' },
      { ...agent, activeTurn: undefined },
      { ...agent, usage: { inputTokens: '很多' } },
      { ...agent, sessionMetrics: [{ label: 'Cost' }] },
      { ...agent, backgroundWork: { count: 1 } },
      { ...agent, rewind: { conversation: true } },
      { ...agent, rewind: undefined },
      { ...agent, cliSession: undefined },
      { ...agent, cliSession: { id: '', resumeCommand: null } },
    ],
  },
  'create 的入参': {
    schema: methods.create.input,
    valid: [
      { agentId: AGENT_ID, workspaceId: 'wks_1', provider: 'claude', message },
      { agentId: AGENT_ID, provider: 'claude', message },
      {
        agentId: AGENT_ID,
        workspaceId: 'wks_1',
        provider: 'codex',
        model: 'gpt',
        modeId: null,
        message,
      },
    ],
    invalid: [
      { agentId: AGENT_ID, workspaceId: 'wks_1', message },
      { agentId: AGENT_ID, workspaceId: 'wks_1', provider: 'claude', message: { text: '没有 id' } },
    ],
  },
  'send 的入参': {
    schema: methods.send.input,
    valid: [
      { agentId: AGENT_ID, message, activeTurnBehavior: 'steer' },
      {
        agentId: AGENT_ID,
        message: { ...message, attachments: [chatHistory] },
        activeTurnBehavior: 'interrupt',
      },
      {
        agentId: AGENT_ID,
        message: { ...message, text: '', attachments: [uploadedImage, uploadedFile] },
        activeTurnBehavior: 'queue',
      },
    ],
    invalid: [
      { agentId: AGENT_ID, message },
      { agentId: AGENT_ID, message, activeTurnBehavior: 'later' },
      {
        agentId: AGENT_ID,
        message: { ...message, attachments: [{ ...uploadedImage, role: 'video' }] },
        activeTurnBehavior: 'steer',
      },
      {
        agentId: AGENT_ID,
        message: { ...message, attachments: [{ ...uploadedFile, size: -1 }] },
        activeTurnBehavior: 'steer',
      },
      {
        agentId: AGENT_ID,
        message: { ...message, attachments: [{ ...uploadedFile, path: '' }] },
        activeTurnBehavior: 'steer',
      },
      {
        agentId: AGENT_ID,
        message: { ...message, attachments: [{ ...chatHistory, kind: 'file' }] },
        activeTurnBehavior: 'steer',
      },
      {
        agentId: AGENT_ID,
        message: { ...message, attachments: [{ ...chatHistory, itemCount: -1 }] },
        activeTurnBehavior: 'steer',
      },
    ],
  },
  'uploadAttachment 的入参': {
    schema: methods.uploadAttachment.input,
    valid: [
      { source: { kind: 'path', path: '/data/me/shot.png' } },
      { source: { kind: 'data', name: 'paste.png', mimeType: 'image/png', data: 'iVBORw0KGgo=' } },
    ],
    invalid: [
      {},
      { source: { kind: 'path', path: '' } },
      { source: { kind: 'data', name: '', mimeType: 'image/png', data: 'iVBORw0KGgo=' } },
      { source: { kind: 'data', name: 'a.png', mimeType: 'image/png', data: '' } },
      { source: { kind: 'url', url: 'https://example.com/a.png' } },
    ],
  },
  'readUpload 的入参': {
    schema: methods.readUpload.input,
    valid: [{ path: storedImage.path }],
    invalid: [{}, { path: '' }],
  },
  'readUpload 的出参': {
    schema: methods.readUpload.output,
    valid: [{ data: 'iVBORw0KGgo=', mimeType: 'image/png' }],
    invalid: [{ data: 'iVBORw0KGgo=' }, { data: 'x', mimeType: '' }],
  },
  'uploadAttachment 的出参': {
    schema: methods.uploadAttachment.output,
    valid: [{ attachment: uploadedImage }, { attachment: uploadedFile }],
    invalid: [{ attachment: chatHistory }, { attachment: { ...uploadedFile, id: '' } }],
  },
  'forkContext 的入参': {
    schema: methods.forkContext.input,
    valid: [{ agentId: AGENT_ID }, { agentId: AGENT_ID, boundary: { epoch: 'ep', seq: 5 } }],
    invalid: [{}, { agentId: AGENT_ID, boundary: { seq: 5 } }],
  },
  'forkContext 的出参': {
    schema: methods.forkContext.output,
    valid: [{ attachment: chatHistory }],
    invalid: [{ attachment: null }, { attachment: { ...chatHistory, sourceAgentId: 'x' } }],
  },
  'send 的出参': {
    schema: methods.send.output,
    valid: [{ deliveryStatus: 'sent' }, { deliveryStatus: 'queued', queuedMessageId: 'q1' }],
    invalid: [{ deliveryStatus: 'queued' }, { deliveryStatus: 'steered' }],
  },
  'switchProvider 的入参': {
    schema: methods.switchProvider.input,
    valid: [
      { agentId: AGENT_ID, provider: 'codex', message },
      { agentId: AGENT_ID, provider: 'codex', message, activeTurnBehavior: 'queue' },
    ],
    invalid: [{ agentId: AGENT_ID, provider: 'codex', message, activeTurnBehavior: 'steer' }],
  },
  'switchProvider 的出参': {
    schema: methods.switchProvider.output,
    valid: [
      { deliveryStatus: 'switched', agent },
      { deliveryStatus: 'queued', queuedMessageId: 'q1' },
    ],
    invalid: [{ deliveryStatus: 'switched' }],
  },
  'cancel 的入参': { schema: methods.cancel.input, valid: [{ agentId: AGENT_ID }], invalid: [{}] },
  'respond 的入参': {
    schema: methods.respond.input,
    valid: [
      {
        agentId: AGENT_ID,
        requestId: 'perm-1',
        response: { behavior: 'allow', selectedActionId: 'allow' },
      },
      {
        agentId: AGENT_ID,
        requestId: 'perm-1',
        response: { behavior: 'deny', message: '不行', interrupt: true },
      },
    ],
    invalid: [{ agentId: AGENT_ID, requestId: 'perm-1', response: { behavior: 'maybe' } }],
  },
  'archive 的出参': {
    schema: methods.archive.output,
    valid: [{ archivedAt: 'now' }],
    invalid: [{}],
  },
  'unarchive 的入参': {
    schema: methods.unarchive.input,
    valid: [{ agentId: AGENT_ID }],
    invalid: [{}],
  },
  'unarchive 的出参': {
    schema: methods.unarchive.output,
    valid: [agent],
    invalid: [{ ...agent, archivedAt: undefined }],
  },
  'rename 的入参': {
    schema: methods.rename.input,
    valid: [
      { agentId: AGENT_ID, title: '新标题' },
      { agentId: AGENT_ID, title: '  前后有空白  ' },
    ],
    invalid: [
      { agentId: AGENT_ID, title: '' },
      { agentId: AGENT_ID, title: '   ' },
      { agentId: AGENT_ID },
    ],
  },
  'rename 的出参': { schema: methods.rename.output, valid: [{}], invalid: [null] },
  'applyConfig 的入参': {
    schema: methods.applyConfig.input,
    valid: [
      { agentId: AGENT_ID, expectedProvider: 'claude', model: 'opus' },
      { agentId: AGENT_ID, expectedProvider: 'claude', model: null, thinkingOptionId: null },
      { agentId: AGENT_ID, expectedProvider: 'codex', modeId: 'full-access' },
      {
        agentId: AGENT_ID,
        expectedProvider: 'codex',
        model: 'gpt',
        thinkingOptionId: 'high',
        modeId: 'auto',
      },
    ],
    invalid: [
      { agentId: AGENT_ID, expectedProvider: 'claude' },
      { agentId: AGENT_ID, model: 'opus' },
      { agentId: AGENT_ID, expectedProvider: '', model: 'opus' },
      { agentId: AGENT_ID, expectedProvider: 'claude', modeId: null },
    ],
  },
  'applyConfig 的出参': {
    schema: methods.applyConfig.output,
    valid: [{ ...agent, model: 'opus', thinkingOptionId: 'high' }],
    invalid: [{ ...agent, thinkingOptionId: undefined }],
  },
  'clearAttention 的入参': {
    schema: methods.clearAttention.input,
    valid: [{ agentId: AGENT_ID }],
    invalid: [{ agentId: 'not-a-uuid' }],
  },
  'clearAttention 的出参': { schema: methods.clearAttention.output, valid: [{}], invalid: [null] },
  'reload 的入参': {
    schema: methods.reload.input,
    valid: [{ agentId: AGENT_ID }],
    invalid: [{}],
  },
  'reload 的出参': {
    schema: methods.reload.output,
    valid: [agent],
    invalid: [{ ...agent, status: 'reloading' }],
  },
  'withdrawQueued 的入参': {
    schema: methods.withdrawQueued.input,
    valid: [{ agentId: AGENT_ID, messageId: 'q1' }],
    invalid: [{ agentId: AGENT_ID, messageId: '' }, { agentId: AGENT_ID }],
  },
  'withdrawQueued 的出参': {
    schema: methods.withdrawQueued.output,
    valid: [{ item: queue.items[0] }],
    invalid: [{}, { item: { id: 'q1', text: '缺字段' } }],
  },
  'promoteQueued 的入参': {
    schema: methods.promoteQueued.input,
    valid: [
      { agentId: AGENT_ID, messageId: 'q1', activeTurnBehavior: 'steer' },
      { agentId: AGENT_ID, messageId: 'q1', activeTurnBehavior: 'interrupt' },
    ],
    invalid: [
      { agentId: AGENT_ID, messageId: 'q1' },
      { agentId: AGENT_ID, messageId: 'q1', activeTurnBehavior: 'queue' },
      { agentId: AGENT_ID, messageId: 'q1', activeTurnBehavior: 'later' },
    ],
  },
  'promoteQueued 的出参': { schema: methods.promoteQueued.output, valid: [{}], invalid: [null] },
  'fetchTimeline 的入参': {
    schema: methods.fetchTimeline.input,
    valid: [
      { agentId: AGENT_ID, direction: 'tail' },
      { agentId: AGENT_ID, direction: 'before', cursor: { epoch: 'ep', seq: 3 }, limit: 40 },
    ],
    invalid: [
      { agentId: AGENT_ID, direction: 'before' },
      { agentId: AGENT_ID, direction: 'tail', limit: 0 },
      { agentId: AGENT_ID, direction: 'tail', limit: 201 },
    ],
  },
  'fetchTimeline 的出参': {
    schema: methods.fetchTimeline.output,
    valid: [page],
    invalid: [{ ...page, epoch: '' }],
  },
  'listProviders 的出参': {
    schema: methods.listProviders.output,
    valid: [
      {
        providers: [
          {
            id: 'claude',
            label: 'Claude',
            cli: 'claude',
            source: 'official',
            description: null,
            status: 'ready',
            error: null,
            defaultModeId: 'default',
            modes: [{ id: 'default', label: 'Always Ask', description: '每次都问' }],
            models: [
              {
                id: 'sonnet',
                label: 'Sonnet',
                isDefault: true,
                thinkingOptions: [{ id: 'high', label: 'High' }],
                defaultThinkingOptionId: 'high',
              },
            ],
          },
          {
            id: 'my-glm',
            label: 'GLM',
            cli: 'claude',
            source: 'custom',
            description: '走别家的模型服务',
            status: 'error',
            error: '认证失败',
            defaultModeId: null,
            modes: [],
            models: [],
          },
        ],
      },
    ],
    invalid: [
      { providers: [{ id: 'claude', label: 'Claude', status: 'broken' }] },
      {
        providers: [
          {
            id: 'my-glm',
            label: 'GLM',
            cli: 'claude',
            source: 'mine',
            description: null,
            status: 'ready',
            error: null,
            defaultModeId: null,
            modes: [],
            models: [],
          },
        ],
      },
    ],
  },
  'list 的参数': {
    schema: topics.list.args,
    valid: [{}, { filter: { includeArchived: true } }],
    invalid: [{ filter: { includeArchived: 'yes' } }],
  },
  'list 的增量': {
    schema: topics.list.event,
    valid: [
      { kind: 'upsert', agent },
      { kind: 'remove', agentId: OTHER_AGENT_ID },
    ],
    invalid: [{ kind: 'upsert' }, { kind: 'delete', agentId: OTHER_AGENT_ID }],
  },
  'timeline 的增量': {
    schema: topics.timeline.event,
    valid: [
      { kind: 'item', item: page.items[0] },
      { kind: 'retire', fromSeq: 3 },
    ],
    invalid: [{ kind: 'retire' }, { kind: 'retire', fromSeq: -1 }, { kind: 'remove', id: 'seq:1' }],
  },
  'queue 的开场': {
    schema: topics.queue.snapshot,
    valid: [queue, { held: false, items: [] }],
    invalid: [{ items: [] }],
  },
  'timeline 的增量：带回合统计的条目': {
    schema: topics.timeline.event,
    valid: [{ kind: 'item', item: { ...page.items[0], turnMetrics } }],
    invalid: [{ kind: 'item', item: { ...page.items[0], turnMetrics: [{ label: 'Elapsed' }] } }],
  },
  'backgroundWork 的参数': {
    schema: topics.backgroundWork.args,
    valid: [{ agentId: AGENT_ID }],
    invalid: [{}],
  },
  'backgroundWork 的开场': {
    schema: topics.backgroundWork.snapshot,
    valid: [backgroundWork, { items: [] }],
    invalid: [{}, { items: [{ ...backgroundWork.items[0], stopToken: 'secret', canStop: 'yes' }] }],
  },
  'backgroundWork 的增量': {
    schema: topics.backgroundWork.event,
    valid: [backgroundWork],
    invalid: [{ items: [{ id: 'bg-1' }] }],
  },
  'stopBackgroundWork 的入参': {
    schema: methods.stopBackgroundWork.input,
    valid: [{ agentId: AGENT_ID, itemId: 'bg-1' }],
    invalid: [{ agentId: AGENT_ID }, { agentId: AGENT_ID, itemId: '' }],
  },
  'listCommands 的入参': {
    schema: methods.listCommands.input,
    valid: [{ agentId: AGENT_ID }],
    invalid: [{}],
  },
  'listCommands 的出参': {
    schema: methods.listCommands.output,
    valid: [
      { commands: [] },
      {
        commands: [
          { name: 'compact', description: '压缩', argumentHint: '[说明]', kind: 'command' },
          { name: 'hello', description: '', argumentHint: null, kind: 'skill' },
        ],
      },
    ],
    invalid: [
      { commands: [{ name: '', description: '', argumentHint: null, kind: 'skill' }] },
      { commands: [{ name: 'hello', description: '', kind: 'skill' }] },
      { commands: [{ name: 'hello', description: '', argumentHint: null, kind: 'plugin' }] },
    ],
  },
  'listDraftCommands 的入参': {
    schema: methods.listDraftCommands.input,
    valid: [
      { provider: 'claude' },
      { provider: 'codex', model: 'm', modeId: null, thinkingOptionId: 'high', workspaceId: 'w' },
    ],
    invalid: [{}, { provider: '' }, { provider: 'claude', workspaceId: '' }],
  },
  'workspaces.searchFiles 的入参': {
    schema: workspacesContract.methods.searchFiles.input,
    valid: [
      { workspaceId: 'wks_1', query: '' },
      { workspaceId: 'wks_1', query: 'app', limit: 100 },
    ],
    invalid: [
      { query: 'app' },
      { workspaceId: 'wks_1' },
      { workspaceId: 'wks_1', query: 'app', limit: 0 },
      { workspaceId: 'wks_1', query: 'app', limit: 101 },
    ],
  },
  'workspaces.searchFiles 的出参': {
    schema: workspacesContract.methods.searchFiles.output,
    valid: [
      { items: [] },
      {
        items: [
          { path: 'src', kind: 'dir' },
          { path: 'src/app.ts', kind: 'file' },
        ],
      },
    ],
    invalid: [
      { items: [{ path: '', kind: 'file' }] },
      { items: [{ path: 'a', kind: 'directory' }] },
    ],
  },
  'rewind 的入参': {
    schema: methods.rewind.input,
    valid: [
      { agentId: AGENT_ID, messageId: 'm-1', mode: 'conversation' },
      { agentId: AGENT_ID, messageId: 'm-1', mode: 'files' },
      { agentId: AGENT_ID, messageId: 'm-1', mode: 'both' },
    ],
    invalid: [
      { agentId: AGENT_ID, messageId: 'm-1' },
      { agentId: AGENT_ID, messageId: '', mode: 'both' },
      { agentId: AGENT_ID, messageId: 'm-1', mode: 'everything' },
    ],
  },
  'subagents 的参数': {
    schema: topics.subagents.args,
    valid: [{ agentId: AGENT_ID }],
    invalid: [{}],
  },
  'subagents 的开场': {
    schema: topics.subagents.snapshot,
    valid: [
      { items: [] },
      { items: [subagent, { ...subagent, id: 'sub-2', parentSubagentId: 'sub-1', title: null }] },
    ],
    invalid: [{}, { items: [{ ...subagent, status: 'paused' }] }, { items: [{ id: 'sub-1' }] }],
  },
  'subagents 的增量': {
    schema: topics.subagents.event,
    valid: [
      { kind: 'upsert', subagent: { ...subagent, status: 'completed' } },
      { kind: 'remove', subagentId: 'sub-1' },
    ],
    invalid: [{ kind: 'upsert' }, { kind: 'remove' }, { kind: 'timeline', subagentId: 'sub-1' }],
  },
  'subagentTimeline 的参数': {
    schema: topics.subagentTimeline.args,
    valid: [{ agentId: AGENT_ID, subagentId: 'sub-1' }],
    invalid: [{ agentId: AGENT_ID }, { agentId: AGENT_ID, subagentId: '' }],
  },
  'subagentTimeline 的开场和增量跟对话的条目流一样': {
    schema: topics.subagentTimeline.snapshot,
    valid: [page],
    invalid: [{}],
  },
  'fetchSubagentTimeline 的入参': {
    schema: methods.fetchSubagentTimeline.input,
    valid: [
      { agentId: AGENT_ID, subagentId: 'sub-1', direction: 'tail' },
      {
        agentId: AGENT_ID,
        subagentId: 'sub-1',
        direction: 'before',
        cursor: { epoch: 'ep', seq: 3 },
        limit: 40,
      },
    ],
    invalid: [
      { agentId: AGENT_ID, direction: 'tail' },
      { agentId: AGENT_ID, subagentId: 'sub-1', direction: 'before' },
      { agentId: AGENT_ID, subagentId: 'sub-1', direction: 'tail', limit: 201 },
    ],
  },
  'fetchSubagentTimeline 的出参': {
    schema: methods.fetchSubagentTimeline.output,
    valid: [page],
    invalid: [{ items: [] }],
  },
  'workspaces.open 的入参': {
    schema: workspacesContract.methods.open.input,
    valid: [{ path: '/tmp/a' }],
    invalid: [{ path: '' }],
  },
  'workspaces.open 的出参': {
    schema: workspacesContract.methods.open.output,
    valid: [{ id: 'wks_1', path: '/tmp/a', name: 'a', kind: 'project' }],
    invalid: [{ id: 'wks_1', path: '/tmp/a', name: 'a' }],
  },
  'workspaces.list 的增量': {
    schema: workspacesContract.topics.list.event,
    valid: [
      { kind: 'upsert', workspace: { id: 'wks_1', path: '/tmp/a', name: 'a', kind: 'project' } },
      {
        kind: 'upsert',
        workspace: {
          id: 'wks_2',
          path: `/tmp/oa/private/${AGENT_ID}`,
          name: AGENT_ID,
          kind: 'private',
        },
      },
      { kind: 'remove', workspaceId: 'wks_1' },
    ],
    invalid: [
      { kind: 'upsert', workspace: { id: 'wks_1', path: '', name: 'a', kind: 'project' } },
      { kind: 'upsert', workspace: { id: 'wks_1', path: '/tmp/a', name: 'a', kind: 'shared' } },
    ],
  },
  'host.status 的开场': {
    schema: hostContract.topics.status.snapshot,
    valid: [{ services: { agents: { available: false, reason: 'starting' } } }],
    invalid: [{ services: { agents: { available: 'no' } } }],
  },
};

describe.each(Object.entries(samples))('%s', (_name, sample) => {
  test.each(sample.valid.map((value) => [value]))('合法：%j', (value) => {
    expect(sample.schema.safeParse(value).success).toBe(true);
  });
  test.each(sample.invalid.map((value) => [value]))('不合法：%j', (value) => {
    expect(sample.schema.safeParse(value).success).toBe(false);
  });
});

// 每一类条目的 data 一个合法样例
const itemSamples: readonly { readonly kind: string; readonly data: unknown }[] = [
  { kind: 'message.user', data: { text: '你好', messageId: 'm-1' } },
  { kind: 'message.user', data: { text: '', messageId: null, images: [storedImage] } },
  { kind: 'message.assistant', data: { text: '好的' } },
  { kind: 'reasoning', data: { text: '想一想' } },
  {
    kind: 'tool.shell',
    data: {
      callId: 'c1',
      name: 'Bash',
      status: 'running',
      error: null,
      detail: { type: 'shell', command: 'ls', exitCode: null },
    },
  },
  {
    kind: 'tool.read',
    data: {
      callId: 'c1',
      name: 'Read',
      status: 'completed',
      error: null,
      detail: { type: 'read', filePath: '/a', offset: 1 },
    },
  },
  {
    kind: 'tool.edit',
    data: {
      callId: 'c1',
      name: 'Edit',
      status: 'completed',
      error: null,
      detail: { type: 'edit', filePath: '/a', unifiedDiff: '@@' },
    },
  },
  {
    kind: 'tool.write',
    data: {
      callId: 'c1',
      name: 'Write',
      status: 'failed',
      error: { reason: '没权限' },
      detail: { type: 'write', filePath: '/a' },
    },
  },
  {
    kind: 'tool.search',
    data: {
      callId: 'c1',
      name: 'Grep',
      status: 'completed',
      error: null,
      detail: {
        type: 'search',
        query: 'x',
        toolName: 'grep',
        webResults: [{ title: 't', url: 'u' }],
      },
    },
  },
  {
    kind: 'tool.fetch',
    data: {
      callId: 'c1',
      name: 'WebFetch',
      status: 'completed',
      error: null,
      detail: { type: 'fetch', url: 'https://example.com', code: 200 },
    },
  },
  {
    kind: 'tool.worktreeSetup',
    data: {
      callId: 'c1',
      name: 'setup',
      status: 'running',
      error: null,
      detail: {
        type: 'worktree_setup',
        worktreePath: '/w',
        branchName: 'b',
        log: '',
        commands: [
          { index: 0, command: 'pnpm i', cwd: '/w', log: '', status: 'running', exitCode: null },
        ],
      },
    },
  },
  {
    kind: 'tool.subAgent',
    data: {
      callId: 'c1',
      name: 'Task',
      status: 'completed',
      error: null,
      detail: { type: 'sub_agent', actions: [{ index: 0, toolName: 'Read' }] },
    },
  },
  {
    kind: 'tool.text',
    data: {
      callId: 'c1',
      name: 'note',
      status: 'completed',
      error: null,
      detail: { type: 'plain_text', text: 'hi' },
    },
  },
  {
    kind: 'tool.plan',
    data: {
      callId: 'c1',
      name: 'ExitPlanMode',
      status: 'completed',
      error: null,
      detail: { type: 'plan', text: '1. 先做' },
    },
  },
  {
    kind: 'tool.question',
    data: {
      callId: 'c1',
      name: 'AskUserQuestion',
      status: 'running',
      error: null,
      detail: {
        questions: [
          {
            question: '用哪个数据库？',
            header: '数据库',
            options: [{ label: 'Postgres', description: '关系型' }, { label: 'SQLite' }],
            multiSelect: false,
          },
        ],
        answers: null,
      },
    },
  },
  {
    kind: 'tool.question',
    data: {
      callId: 'c1',
      name: 'request_user_input',
      status: 'completed',
      error: null,
      detail: {
        questions: [
          {
            question: '要哪些？',
            header: '功能',
            options: [{ label: 'A' }, { label: 'B' }],
            multiSelect: true,
          },
          { question: '叫什么？', header: '名字', options: [], multiSelect: false },
        ],
        answers: ['A, B', null],
      },
    },
  },
  {
    kind: 'tool.unknown',
    data: {
      callId: 'c1',
      name: 'Mystery',
      status: 'canceled',
      error: null,
      detail: { type: 'unknown', input: { a: 1 }, output: null },
    },
  },
  { kind: 'todo', data: { items: [{ text: '写测试', completed: false, status: 'in_progress' }] } },
  { kind: 'error', data: { message: '出错了' } },
  { kind: 'notification', data: { level: 'warning', message: '注意' } },
  { kind: 'compaction', data: { status: 'completed', trigger: 'auto', preTokens: 1000 } },
  {
    kind: 'providerSwitch',
    data: {
      fromProvider: 'claude',
      toProvider: 'codex',
      fromModel: null,
      toModel: 'gpt',
      context: { includedItems: 4, truncated: false, charCount: 120, budgetChars: 100000 },
    },
  },
];

describe('条目', () => {
  test.each(itemSamples.map((sample) => [sample.kind, sample.data]))(
    '%s 的样例合法',
    (kind, data) => {
      expect(chatItemSchema.safeParse({ ...itemBase, id: 'x', kind, data }).success).toBe(true);
    },
  );

  test('不认识的条目类型校验失败', () => {
    expect(
      chatItemSchema.safeParse({ ...itemBase, id: 'x', kind: 'tool.teleport', data: {} }).success,
    ).toBe(false);
  });

  test.each([
    ['没有问题', { questions: [], answers: null }],
    [
      '答案跟问题对不齐',
      { questions: [{ question: 'q', header: 'h', options: [], multiSelect: false }], answers: [] },
    ],
    [
      '问题缺短标题',
      { questions: [{ question: 'q', options: [], multiSelect: false }], answers: null },
    ],
  ])('提问的细节不合法：%s', (_name, detail) => {
    const data = {
      callId: 'c1',
      name: 'AskUserQuestion',
      status: 'completed',
      error: null,
      detail,
    };
    expect(
      chatItemSchema.safeParse({ ...itemBase, id: 'x', kind: 'tool.question', data }).success,
    ).toBe(false);
  });

  test('工具调用的细节跟条目类型对不上时校验失败', () => {
    const data = {
      callId: 'c1',
      name: 'Bash',
      status: 'running',
      error: null,
      detail: { type: 'read', filePath: '/a' },
    };
    expect(
      chatItemSchema.safeParse({ ...itemBase, id: 'x', kind: 'tool.shell', data }).success,
    ).toBe(false);
  });
});

test('三个服务的方法和话题都在', () => {
  expect(Object.keys(agentsContract.methods).toSorted()).toEqual([
    'applyConfig',
    'archive',
    'cancel',
    'clearAttention',
    'create',
    'fetchSubagentTimeline',
    'fetchTimeline',
    'forkContext',
    'get',
    'listCommands',
    'listDraftCommands',
    'listProviders',
    'markUnread',
    'promoteQueued',
    'readUpload',
    'reload',
    'rename',
    'respond',
    'rewind',
    'send',
    'stopBackgroundWork',
    'switchProvider',
    'unarchive',
    'uploadAttachment',
    'withdrawQueued',
  ]);
  expect(Object.keys(agentsContract.topics).toSorted()).toEqual([
    'backgroundWork',
    'list',
    'queue',
    'subagentTimeline',
    'subagents',
    'timeline',
  ]);
  expect(agentsContract.topics.subagentTimeline.sequence).toBe('source');
  expect(agentsContract.topics.timeline.sequence).toBe('source');
  expect(agentsContract.methods.respond.risk).toBe('privileged');
});

test('新方法的风险等级', () => {
  const { methods: all } = agentsContract;
  expect({
    rename: all.rename.risk,
    unarchive: all.unarchive.risk,
    applyConfig: all.applyConfig.risk,
    clearAttention: all.clearAttention.risk,
    markUnread: all.markUnread.risk,
    reload: all.reload.risk,
    withdrawQueued: all.withdrawQueued.risk,
    promoteQueued: all.promoteQueued.risk,
    stopBackgroundWork: all.stopBackgroundWork.risk,
    listCommands: all.listCommands.risk,
    listDraftCommands: all.listDraftCommands.risk,
    rewind: all.rewind.risk,
    uploadAttachment: all.uploadAttachment.risk,
    readUpload: all.readUpload.risk,
  }).toEqual({
    rename: 'safe',
    unarchive: 'safe',
    applyConfig: 'privileged',
    clearAttention: 'safe',
    markUnread: 'safe',
    reload: 'destructive',
    withdrawQueued: 'safe',
    promoteQueued: 'privileged',
    stopBackgroundWork: 'destructive',
    listCommands: 'read',
    listDraftCommands: 'read',
    rewind: 'destructive',
    uploadAttachment: 'privileged',
    readUpload: 'read',
  });
});

test('png、jpeg、gif、webp 当图片交给模型，别的当文件', () => {
  expect(
    ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'IMAGE/PNG'].map(attachmentRoleOf),
  ).toEqual(['image', 'image', 'image', 'image', 'image']);
  expect(['image/svg+xml', 'image/heic', 'text/markdown'].map(attachmentRoleOf)).toEqual([
    'file',
    'file',
    'file',
  ]);
});

test('改名的标题去掉首尾空白', () => {
  expect(
    agentsContract.methods.rename.input.parse({ agentId: AGENT_ID, title: '  新标题 ' }),
  ).toEqual({
    agentId: AGENT_ID,
    title: '新标题',
  });
});

test('回合统计只挂在回复和工具调用上；后台任务的开场不带停用的凭据', () => {
  const userItem = {
    ...itemBase,
    id: 'seq:1',
    kind: 'message.user',
    data: { text: '你好', messageId: 'm-1' },
  };
  expect(chatItemSchema.parse({ ...userItem, turnMetrics })).not.toHaveProperty('turnMetrics');
  expect(chatItemSchema.parse({ ...page.items[0], turnMetrics })).toHaveProperty(
    'turnMetrics',
    turnMetrics,
  );
  const [first] = backgroundWork.items;
  const parsed = topics.backgroundWork.snapshot.parse({
    items: [{ ...first, stopToken: 'secret' }],
  });
  expect(parsed.items[0]).not.toHaveProperty('stopToken');
});
