/**
 * 按脚本回答的假引擎：只给对话服务的单测用，实现方法对照表的全部条目。条目流记成一行行原始条目，
 * 拉历史时按真实的投影规则合好再给，跟真引擎的形状一样。真实引擎上的行为由契约测试验。
 */
import { MANAGED_LABEL } from '../client/engine-gateway.ts';
import type {
  EngineConfigInput,
  EngineDraftCommandsInput,
  EngineFileUpload,
  EngineMessage,
  EnginePermissionResponse,
  EnginePort,
} from '../client/engine-port.ts';
import type {
  AgentListListener,
  BackgroundWorkListener,
  EngineWatch,
  QueueListener,
  SubagentListener,
  TimelineListener,
  WorkspaceListListener,
} from '../client/engine-watchers.ts';
import type { RewindMode, z } from '@openatelier/sdk';
import {
  engineItemSchema,
  type engineQueuedMessageSchema,
  type EngineAgent,
  type EngineBackgroundWorkItem,
  type EngineCommand,
  type EngineFileMatch,
  type EngineForkContext,
  type EngineMetric,
  type EngineProvider,
  type EngineQueueMiss,
  type EngineRetirement,
  type EngineSubagent,
  type EngineTimelinePage,
  type EngineUploadedFile,
  type EngineWithdrawal,
  type EngineWorkspace,
} from '../translate/engine-shapes.ts';
import { TimelineProjection } from '../translate/projection.ts';

/** 假引擎排队里的一项，照引擎的形状。 */
export type FakeQueuedMessage = z.input<typeof engineQueuedMessageSchema>;

interface StoredRow {
  readonly seq: number;
  readonly item: unknown;
  /** 对话的行都有回合 id；子 agent 的过程没有。 */
  readonly turnId: string | undefined;
  /** 回合跑完时挂上的统计：照引擎，记在尾巴那一条合到的最后一行上。 */
  turnMetrics?: readonly EngineMetric[];
}

const READY: EngineWatch = { ready: Promise.resolve(), release: async () => undefined };
const TIMESTAMP = '2026-12-04T00:00:00.000Z';
// 没有行时分叉历史报的条数：照测试里常用的「两轮」
const FAKE_FORK_ITEM_COUNT = 4;
// 假引擎存文件的目录：只是个名字，不真的写盘
const FAKE_UPLOADS = '/fake-engine/uploads';
/** 子 agent 的过程有自己的 epoch，跟所属对话的不是一个。 */
const SUBAGENT_EPOCH = 'sub-epoch';

function subagentKey(agentId: string, subagentId: string): string {
  return `${agentId}\n${subagentId}`;
}

export class FakeEnginePort implements EnginePort {
  readonly agents = new Map<string, EngineAgent>();
  readonly workspaces = new Map<string, EngineWorkspace>();
  readonly calls: string[] = [];
  readonly responses: EnginePermissionResponse[] = [];
  epoch = 'epoch-1';
  providers: EngineProvider[] = [];
  /** 列命令、找文件时回的。 */
  commands: EngineCommand[] = [];
  files: EngineFileMatch[] = [];
  /** 设了就让列命令失败，错误文字是它。 */
  commandsFailure: string | undefined;
  readonly draftCommandRequests: EngineDraftCommandsInput[] = [];
  // 还在对话里的行；被撤掉的照引擎离开对话（这里直接拿掉），留下一条退役
  private readonly rows = new Map<string, StoredRow[]>();
  private readonly retirements = new Map<string, EngineRetirement[]>();
  // 每个对话的条目流走到的 seq：行和退役各占一个
  private readonly headSeq = new Map<string, number>();
  /** 设了就让下一次撤回失败，错误文字是它。 */
  rewindFailure: string | undefined;
  /** 建对话、发消息、换提供方时交来的消息，按先后。 */
  readonly sentMessages: EngineMessage[] = [];
  /** 设了就让取分叉历史失败，错误文字是它。 */
  forkContextFailure: string | undefined;
  /** 取分叉历史时给的附件；设成 `null` 模拟引擎没给。 */
  forkContextAttachment: EngineForkContext['attachment'] = {
    type: 'text',
    mimeType: 'text/plain',
    contextKind: 'chat_history',
    title: 'Chat history',
    text: '<chat-history-summary>两轮</chat-history-summary>',
  };
  /** 交来存的文件，按先后；`bytes` 是交来的内容。 */
  readonly uploads: (EngineUploadedFile & { readonly bytes: Uint8Array })[] = [];
  /** 设了就让下一次存文件失败，错误文字是它。 */
  uploadFailure: string | undefined;
  private readonly subagents = new Map<string, EngineSubagent>();
  private readonly subagentRows = new Map<string, StoredRow[]>();
  private subagentListener: SubagentListener | undefined;
  private readonly queued = new Map<string, FakeQueuedMessage[]>();
  private readonly timelineListeners = new Map<string, TimelineListener>();
  private readonly queueListeners = new Map<string, QueueListener>();
  private readonly backgroundWork = new Map<string, EngineBackgroundWorkItem[]>();
  private backgroundWorkListener: BackgroundWorkListener | undefined;
  /** 设了就让下一次停后台任务失败，错误文字是它。 */
  stopFailure: string | undefined;
  private agentListener: AgentListListener | undefined;
  private workspaceListener: WorkspaceListListener | undefined;

  addWorkspace(id: string, path: string): EngineWorkspace {
    const workspace = { id, workspaceDirectory: path };
    this.workspaces.set(id, workspace);
    this.workspaceListener?.upsert(workspace);
    return workspace;
  }

  putAgent(agent: EngineAgent): void {
    this.agents.set(agent.id, agent);
    this.agentListener?.upsert(agent);
  }

  /** 引擎删了一个对话：推一条「删除」。 */
  deleteAgent(agentId: string): void {
    this.agents.delete(agentId);
    this.agentListener?.remove(agentId);
  }

  /** 引擎再推一次整份对话（重连时那样）；`isComplete` 为假时当成只是第一页。 */
  resendAgentList(isComplete: boolean): void {
    this.agentListener?.snapshot([...this.agents.values()], isComplete);
  }

  updateAgent(agentId: string, patch: Partial<EngineAgent>): void {
    const agent = this.agents.get(agentId);
    if (agent === undefined) {
      throw new Error(`假引擎里没有 ${agentId}`);
    }
    this.putAgent({ ...agent, ...patch });
  }

  /** 往条目流里记一行（可以是引擎新加的、我们认不出的）；`shouldDeliver` 为假时只记不推（模拟断线期间漏掉的）。 */
  appendRow(
    agentId: string,
    item: unknown,
    options: { turnId?: string; shouldDeliver?: boolean } = {},
  ): number {
    const rows = this.rows.get(agentId) ?? [];
    const seq = this.takeSeq(agentId);
    rows.push({ seq, item, turnId: options.turnId ?? 'turn-1' });
    this.rows.set(agentId, rows);
    if (options.shouldDeliver !== false) {
      this.timelineListeners.get(agentId)?.row({
        epoch: this.epoch,
        seq,
        timestamp: TIMESTAMP,
        provider: 'claude',
        turnId: options.turnId ?? 'turn-1',
        item,
      });
    }
    return seq;
  }

  /** 放进或换掉一个子 agent，并照引擎推给订阅方。 */
  putSubagent(subagent: EngineSubagent): void {
    this.subagents.set(subagentKey(subagent.parentAgentId, subagent.id), subagent);
    this.subagentListener?.upsert(subagent);
  }

  /** 一个子 agent 离开了（起它的工具调用被撤回）。 */
  removeSubagent(parentAgentId: string, subagentId: string): void {
    this.subagents.delete(subagentKey(parentAgentId, subagentId));
    this.subagentListener?.remove({ parentAgentId, subagentId });
  }

  /** 往一个子 agent 的过程里记一行；`shouldDeliver` 为假时只记不推（模拟漏掉的）。 */
  appendSubagentRow(
    ref: { readonly parentAgentId: string; readonly subagentId: string },
    item: unknown,
    options: { shouldDeliver?: boolean } = {},
  ): void {
    const key = subagentKey(ref.parentAgentId, ref.subagentId);
    const rows = this.subagentRows.get(key) ?? [];
    const seq = (rows.at(-1)?.seq ?? 0) + 1;
    rows.push({ seq, item, turnId: undefined });
    this.subagentRows.set(key, rows);
    if (options.shouldDeliver !== false) {
      this.subagentListener?.row(ref, {
        epoch: SUBAGENT_EPOCH,
        seq,
        timestamp: TIMESTAMP,
        provider: 'claude',
        turnId: undefined,
        item,
      });
    }
  }

  private takeSeq(agentId: string): number {
    const seq = (this.headSeq.get(agentId) ?? 0) + 1;
    this.headSeq.set(agentId, seq);
    return seq;
  }

  /**
   * 照引擎撤掉对话：从 `fromSeq` 起的行离开对话，记一条退役（它自己占一个 seq）并推给订阅方；
   * `shouldDeliver` 为假时只记不推（模拟断线期间漏掉的）。
   */
  retireFrom(agentId: string, fromSeq: number, options: { shouldDeliver?: boolean } = {}): void {
    const rows = this.rows.get(agentId) ?? [];
    this.rows.set(
      agentId,
      rows.filter((row) => row.seq < fromSeq),
    );
    const retirement = { seq: this.takeSeq(agentId), retireFromSeq: fromSeq };
    this.retirements.set(agentId, [...(this.retirements.get(agentId) ?? []), retirement]);
    if (options.shouldDeliver !== false) {
      this.timelineListeners.get(agentId)?.rewound({ epoch: this.epoch, ...retirement });
    }
  }

  /**
   * 一轮跑完：照引擎把统计记到这一轮尾巴那一条上（之后拉历史带着它），并推一次回合结束的事件；
   * `shouldDeliver` 为假时只记不推。
   */
  completeTurn(
    agentId: string,
    metrics: readonly EngineMetric[],
    options: { turnId?: string; shouldDeliver?: boolean } = {},
  ): void {
    const turnId = options.turnId ?? 'turn-1';
    const rows = this.rows.get(agentId) ?? [];
    const footer = projectionOf(rows).stampTurnMetrics(metrics, { turnId, atSeq: 0 });
    const stored = rows.find((row) => row.seq === footer?.seqEnd);
    if (stored !== undefined) {
      stored.turnMetrics = metrics;
    }
    if (options.shouldDeliver !== false) {
      this.timelineListeners.get(agentId)?.turnCompleted({ turnId, metrics });
    }
  }

  /**
   * 摆这个对话的后台任务清单：照引擎先推一份整份、再把个数记到对话快照上；`shouldDeliver` 为假时只摆不推
   * （引擎还没推过的样子）。没摆过清单的对话，照引擎向它要清单会报错。
   */
  setBackgroundWork(
    agentId: string,
    items: readonly EngineBackgroundWorkItem[],
    options: { shouldDeliver?: boolean } = {},
  ): void {
    this.backgroundWork.set(agentId, [...items]);
    if (options.shouldDeliver !== false) {
      this.backgroundWorkListener?.(agentId, items);
    }
    const agent = this.agents.get(agentId);
    if (agent !== undefined) {
      this.putAgent({ ...agent, backgroundWork: { count: items.length } });
    }
  }

  restoreTimeline(agentId: string): void {
    this.timelineListeners.get(agentId)?.restored();
  }

  replaceTimeline(agentId: string): void {
    this.timelineListeners.get(agentId)?.replaced();
  }

  pushQueue(agentId: string, isHeld: boolean, items: readonly unknown[]): void {
    this.queueListeners.get(agentId)?.(isHeld, items);
  }

  /** 往对话的排队里放几条，并推给订阅方。 */
  setQueue(agentId: string, items: readonly FakeQueuedMessage[]): void {
    this.queued.set(agentId, [...items]);
    this.pushQueue(agentId, false, items);
  }

  async openWorkspace(path: string): Promise<EngineWorkspace> {
    this.calls.push(`openWorkspace ${path}`);
    const existing = [...this.workspaces.values()].find(
      (workspace) => workspace.workspaceDirectory === path,
    );
    return existing ?? this.addWorkspace(`wks_${this.workspaces.size + 1}`, path);
  }

  async getAgent(agentId: string): Promise<EngineAgent | undefined> {
    return this.agents.get(agentId);
  }

  async createAgent(input: Parameters<EnginePort['createAgent']>[0]): Promise<EngineAgent> {
    this.calls.push(`createAgent ${input.agentId} ${input.cwd}`);
    this.sentMessages.push(input.message);
    const existing = this.agents.get(input.agentId);
    if (existing !== undefined) {
      return existing;
    }
    const agent = {
      ...fakeAgent({ id: input.agentId, workspaceId: input.workspaceId, cwd: input.cwd }),
      provider: input.provider,
    };
    this.putAgent(agent);
    return agent;
  }

  async sendMessage(
    agentId: string,
    message: EngineMessage,
    activeTurnBehavior: 'interrupt' | 'steer' | 'queue',
  ) {
    this.calls.push(`sendMessage ${agentId} ${activeTurnBehavior} ${message.text}`);
    this.sentMessages.push(message);
    const isQueued =
      activeTurnBehavior === 'queue' && this.agents.get(agentId)?.status === 'running';
    return { queuedMessageId: isQueued ? message.messageId : undefined };
  }

  async switchProvider(agentId: string, input: Parameters<EnginePort['switchProvider']>[1]) {
    this.calls.push(
      `switchProvider ${agentId} ${input.provider} queue=${String(input.shouldQueue)}`,
    );
    this.sentMessages.push(input.message);
    if (input.shouldQueue) {
      return { agent: undefined, queuedMessageId: input.message.messageId };
    }
    this.updateAgent(agentId, { provider: input.provider });
    return { agent: this.agents.get(agentId), queuedMessageId: undefined };
  }

  async cancel(agentId: string): Promise<void> {
    this.calls.push(`cancel ${agentId}`);
  }

  async respondToPermission(
    agentId: string,
    requestId: string,
    response: EnginePermissionResponse,
  ) {
    this.calls.push(`respondToPermission ${agentId} ${requestId}`);
    this.responses.push(response);
    const agent = this.agents.get(agentId);
    if (agent !== undefined) {
      const pendingPermissions = agent.pendingPermissions.filter(
        (request) => request.id !== requestId,
      );
      this.updateAgent(agentId, { pendingPermissions });
    }
  }

  async archive(agentId: string): Promise<string> {
    this.calls.push(`archive ${agentId}`);
    this.updateAgent(agentId, { archivedAt: TIMESTAMP });
    return TIMESTAMP;
  }

  async rename(agentId: string, title: string): Promise<void> {
    this.calls.push(`rename ${agentId} ${title}`);
    this.updateAgent(agentId, { title });
  }

  async refresh(agentId: string): Promise<void> {
    this.calls.push(`refresh ${agentId}`);
    this.updateAgent(agentId, { archivedAt: null, status: 'idle' });
  }

  /** 照引擎：归档、提供方对不上就拒；按模型 → 模式 → 思考强度一步步改，模式不在可选的里面就停在那一步。 */
  async applyConfig(agentId: string, input: EngineConfigInput): Promise<void> {
    this.calls.push(`applyConfig ${agentId} ${JSON.stringify(input)}`);
    const agent = this.agents.get(agentId);
    if (agent === undefined || (agent.archivedAt ?? null) !== null) {
      throw new Error(`Agent ${agentId} is not available`);
    }
    if (agent.provider !== input.expectedProvider) {
      throw new Error(`Agent provider changed to ${agent.provider}`);
    }
    if (input.model !== undefined) {
      this.updateAgent(agentId, { model: input.model });
    }
    if (input.modeId !== undefined) {
      if (!agent.availableModes.some((mode) => mode.id === input.modeId)) {
        throw new Error(`Unknown mode ${input.modeId}`);
      }
      this.updateAgent(agentId, { currentModeId: input.modeId });
    }
    if (input.thinkingOptionId !== undefined) {
      this.updateAgent(agentId, { thinkingOptionId: input.thinkingOptionId });
    }
  }

  async clearAttention(agentId: string): Promise<void> {
    this.calls.push(`clearAttention ${agentId}`);
    this.updateAgent(agentId, { requiresAttention: false, attentionReason: null });
  }

  async withdrawQueued(agentId: string, messageId: string): Promise<EngineWithdrawal> {
    this.calls.push(`withdrawQueued ${agentId} ${messageId}`);
    const items = this.queued.get(agentId) ?? [];
    const index = items.findIndex((item) => item.id === messageId);
    const miss = queueMiss(items[index]);
    if (miss !== undefined) {
      return { withdrawn: false, reason: miss };
    }
    const [item] = items.splice(index, 1);
    this.pushQueue(agentId, false, items);
    return { withdrawn: true, item: { ...item, sender: { kind: 'user' } } };
  }

  async promoteQueued(
    agentId: string,
    messageId: string,
    activeTurnBehavior: 'interrupt' | 'steer',
  ): Promise<EngineQueueMiss | undefined> {
    this.calls.push(`promoteQueued ${agentId} ${messageId} ${activeTurnBehavior}`);
    const items = this.queued.get(agentId) ?? [];
    const index = items.findIndex((item) => item.id === messageId);
    const miss = queueMiss(items[index]);
    if (miss !== undefined) {
      return miss;
    }
    items.splice(0, index + 1);
    this.pushQueue(agentId, false, items);
    return undefined;
  }

  /** 照引擎存一份：id 按先后编，路径在假的上传目录里，大小按交来的内容算。 */
  async uploadFile(file: EngineFileUpload): Promise<EngineUploadedFile> {
    this.calls.push(`uploadFile ${file.fileName} ${file.mimeType}`);
    if (this.uploadFailure !== undefined) {
      throw new Error(this.uploadFailure);
    }
    const id = `upload_${String(this.uploads.length + 1)}`;
    const stored: EngineUploadedFile = {
      type: 'uploaded_file',
      id,
      fileName: file.fileName,
      mimeType: file.mimeType,
      size: file.bytes.byteLength,
      path: `${FAKE_UPLOADS}/${id}/${file.fileName}`,
    };
    this.uploads.push({ ...stored, bytes: file.bytes });
    return stored;
  }

  /** 照引擎回到边界为止的历史：这里固定给 `forkContextAttachment`，条数按边界前的行数算。 */
  async forkContext(
    agentId: string,
    boundary: { readonly epoch: string; readonly seq: number } | undefined,
  ): Promise<EngineForkContext> {
    const at = boundary === undefined ? 'now' : `${boundary.epoch}:${boundary.seq}`;
    this.calls.push(`forkContext ${agentId} ${at}`);
    if (this.forkContextFailure !== undefined) {
      throw new Error(this.forkContextFailure);
    }
    const rows = this.rows.get(agentId) ?? [];
    const counted = rows.filter((row) => boundary === undefined || row.seq <= boundary.seq);
    return {
      attachment: this.forkContextAttachment,
      itemCount: counted.length === 0 ? FAKE_FORK_ITEM_COUNT : counted.length,
      boundaryMessageId: null,
      boundaryCursor: boundary === undefined ? null : { ...boundary },
    };
  }

  /** 撤对话时照引擎找那条用户消息，从它起退役；只把文件改回去不动条目流。 */
  async rewind(agentId: string, messageId: string, mode: RewindMode): Promise<void> {
    this.calls.push(`rewind ${agentId} ${messageId} ${mode}`);
    if (this.rewindFailure !== undefined) {
      throw new Error(this.rewindFailure);
    }
    if (mode === 'files') {
      return;
    }
    const target = (this.rows.get(agentId) ?? []).find((row) => isPrompt(row.item, messageId));
    if (target === undefined) {
      throw new Error(`Rewind target ${messageId} not found`);
    }
    this.retireFrom(agentId, target.seq);
  }

  async fetchTimeline(
    agentId: string,
    input: Parameters<EnginePort['fetchTimeline']>[1],
  ): Promise<EngineTimelinePage> {
    this.calls.push(`fetchTimeline ${agentId} ${input.direction} ${input.projection}`);
    const isStale = input.cursor !== undefined && input.cursor.epoch !== this.epoch;
    const after = isStale ? 0 : seqToReadAfter(input);
    const selected = (this.rows.get(agentId) ?? []).filter((row) => row.seq > after);
    const retirements = (this.retirements.get(agentId) ?? []).filter((each) => each.seq > after);
    return {
      epoch: this.epoch,
      reset: isStale,
      startCursor: this.cursorAt(selected[0]?.seq),
      endCursor: this.cursorAt(this.headSeq.get(agentId)),
      hasOlder: false,
      hasNewer: false,
      entries: input.projection === 'projected' ? projected(selected) : canonical(selected),
      retirements,
    };
  }

  private cursorAt(seq: number | undefined): { epoch: string; seq: number } | null {
    return seq === undefined ? null : { epoch: this.epoch, seq };
  }

  async listSubagents(agentId: string): Promise<EngineSubagent[]> {
    this.calls.push(`listSubagents ${agentId}`);
    return [...this.subagents.values()].filter((each) => each.parentAgentId === agentId);
  }

  /** 照引擎：只给合好的页；没有这个子 agent 报错。 */
  async fetchSubagentTimeline(
    agentId: string,
    subagentId: string,
    input: Parameters<EnginePort['fetchSubagentTimeline']>[2],
  ): Promise<EngineTimelinePage> {
    this.calls.push(`fetchSubagentTimeline ${agentId} ${subagentId} ${input.direction}`);
    const key = subagentKey(agentId, subagentId);
    if (!this.subagents.has(key)) {
      throw new Error('Provider subagent not found');
    }
    const rows = this.subagentRows.get(key) ?? [];
    const selected = rows.filter((row) => row.seq > seqToReadAfter(input));
    return {
      epoch: SUBAGENT_EPOCH,
      reset: false,
      startCursor:
        selected[0] === undefined ? null : { epoch: SUBAGENT_EPOCH, seq: selected[0].seq },
      endCursor: lastCursorOf(rows),
      hasOlder: false,
      hasNewer: false,
      entries: projected(selected),
    };
  }

  async listBackgroundWork(agentId: string): Promise<EngineBackgroundWorkItem[]> {
    this.calls.push(`listBackgroundWork ${agentId}`);
    const items = this.backgroundWork.get(agentId);
    if (items === undefined) {
      throw new Error('Background work inventory is unavailable');
    }
    return items;
  }

  async stopBackgroundWork(agentId: string, item: EngineBackgroundWorkItem): Promise<void> {
    this.calls.push(`stopBackgroundWork ${agentId} ${item.id} ${String(item.stopToken)}`);
    if (this.stopFailure !== undefined) {
      throw new Error(this.stopFailure);
    }
    const remaining = (this.backgroundWork.get(agentId) ?? []).filter(
      (each) => each.id !== item.id,
    );
    this.setBackgroundWork(agentId, remaining);
  }

  async listProviders(): Promise<EngineProvider[]> {
    return this.providers;
  }

  async listCommands(agentId: string): Promise<EngineCommand[]> {
    this.calls.push(`listCommands ${agentId}`);
    return this.answerCommands();
  }

  async listDraftCommands(input: EngineDraftCommandsInput): Promise<EngineCommand[]> {
    this.draftCommandRequests.push(input);
    return this.answerCommands();
  }

  private answerCommands(): EngineCommand[] {
    if (this.commandsFailure !== undefined) {
      throw new Error(this.commandsFailure);
    }
    return this.commands;
  }

  async searchFiles(cwd: string, query: string, limit: number): Promise<EngineFileMatch[]> {
    this.calls.push(`searchFiles ${cwd} ${JSON.stringify(query)} ${limit}`);
    return this.files;
  }

  watchAgents(listener: AgentListListener): EngineWatch {
    this.agentListener = listener;
    listener.snapshot([...this.agents.values()], true);
    return READY;
  }

  watchWorkspaces(listener: WorkspaceListListener): EngineWatch {
    this.workspaceListener = listener;
    listener.snapshot([...this.workspaces.values()]);
    return READY;
  }

  watchTimeline(agentId: string, listener: TimelineListener): EngineWatch {
    this.calls.push(`watchTimeline ${agentId}`);
    this.timelineListeners.set(agentId, listener);
    return {
      ready: Promise.resolve(),
      release: async () => {
        this.calls.push(`releaseTimeline ${agentId}`);
        this.timelineListeners.delete(agentId);
      },
    };
  }

  watchQueue(agentId: string, listener: QueueListener): EngineWatch {
    this.queueListeners.set(agentId, listener);
    listener(false, []);
    return READY;
  }

  watchSubagents(listener: SubagentListener): EngineWatch {
    this.subagentListener = listener;
    return READY;
  }

  watchBackgroundWork(listener: BackgroundWorkListener): EngineWatch {
    this.backgroundWorkListener = listener;
    return READY;
  }
}

function lastCursorOf(rows: readonly StoredRow[]): { epoch: string; seq: number } | null {
  const last = rows.at(-1);
  return last === undefined ? null : { epoch: SUBAGENT_EPOCH, seq: last.seq };
}

// 这一页从哪个 seq 之后读：只有「追赶」带着游标往后读，别的都从头
function seqToReadAfter(input: Parameters<EnginePort['fetchTimeline']>[1]): number {
  return input.direction === 'after' ? (input.cursor?.seq ?? 0) : 0;
}

// 是不是这条用户消息：照引擎，客户端发来的 id 和提供方给的 id 都认
function isPrompt(item: unknown, messageId: string): boolean {
  const parsed = engineItemSchema.safeParse(item);
  if (!parsed.success || parsed.data.type !== 'user_message') {
    return false;
  }
  return parsed.data.clientMessageId === messageId || parsed.data.messageId === messageId;
}

function queueMiss(item: FakeQueuedMessage | undefined): EngineQueueMiss | undefined {
  if (item === undefined) {
    return 'not_found';
  }
  return item.state === 'dispatching' ? 'already_dispatching' : undefined;
}

function toEntry(row: {
  seqStart: number;
  seqEnd: number;
  item: unknown;
  turnId: string | undefined;
  turnMetrics?: readonly EngineMetric[] | undefined;
}) {
  return {
    provider: 'claude',
    item: row.item,
    turnId: row.turnId,
    timestamp: TIMESTAMP,
    seqStart: row.seqStart,
    seqEnd: row.seqEnd,
    ...(row.turnMetrics === undefined ? {} : { turnMetrics: [...row.turnMetrics] }),
  };
}

function canonical(rows: readonly StoredRow[]) {
  return rows.map((row) => toEntry({ ...row, seqStart: row.seq, seqEnd: row.seq }));
}

function projectionOf(rows: readonly StoredRow[]): TimelineProjection {
  const projection = new TimelineProjection();
  for (const row of rows) {
    const item = engineItemSchema.safeParse(row.item);
    if (item.success) {
      projection.append({
        ...toEntry({ ...row, seqStart: row.seq, seqEnd: row.seq }),
        item: item.data,
      });
    }
  }
  return projection;
}

function projected(rows: readonly StoredRow[]) {
  return projectionOf(rows).list().map(toEntry);
}

/** 一个在跑的子 agent，照真 claude 的样子：`id` 和 `toolCallId` 都是起它的那条工具调用的 id。 */
export function fakeSubagent(
  parentAgentId: string,
  id: string,
  fields: Partial<EngineSubagent> = {},
): EngineSubagent {
  return {
    id,
    parentAgentId,
    parentSubagentId: null,
    provider: 'claude',
    title: 'general-purpose',
    description: '查一下',
    status: 'running',
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
    toolCallId: id,
    subtitle: 'general-purpose · Opus',
    ...fields,
  };
}

/** 一个我们建的、空闲的对话的引擎快照。 */
export function fakeAgent(fields: { id: string; workspaceId?: string; cwd?: string }): EngineAgent {
  return {
    id: fields.id,
    provider: 'claude',
    cwd: fields.cwd ?? '/tmp/project',
    ...(fields.workspaceId === undefined ? {} : { workspaceId: fields.workspaceId }),
    model: null,
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
    lastUserMessageAt: null,
    status: 'idle',
    currentModeId: 'default',
    availableModes: [{ id: 'default', label: 'Always Ask' }],
    pendingPermissions: [],
    title: null,
    labels: { [MANAGED_LABEL.key]: MANAGED_LABEL.value },
    capabilities: {
      supportsRewindConversation: true,
      supportsRewindFiles: true,
      supportsRewindBoth: true,
    },
  };
}
