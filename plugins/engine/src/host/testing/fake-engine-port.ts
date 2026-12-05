/**
 * 按脚本回答的假引擎：只给对话服务的单测用，实现方法对照表的全部条目。条目流记成一行行原始条目，
 * 拉历史时按真实的投影规则合好再给，跟真引擎的形状一样。真实引擎上的行为由契约测试验。
 */
import { MANAGED_LABEL } from '../client/engine-client.ts';
import type { EnginePermissionResponse, EnginePort } from '../client/engine-port.ts';
import type {
  AgentListListener,
  EngineWatch,
  QueueListener,
  TimelineListener,
  WorkspaceListListener,
} from '../client/engine-watchers.ts';
import {
  engineItemSchema,
  type EngineAgent,
  type EngineProvider,
  type EngineTimelinePage,
  type EngineWorkspace,
} from '../translate/engine-shapes.ts';
import { TimelineProjection } from '../translate/projection.ts';

interface StoredRow {
  readonly seq: number;
  readonly item: unknown;
  readonly turnId: string;
}

const READY: EngineWatch = { ready: Promise.resolve(), release: async () => undefined };
const TIMESTAMP = '2026-12-04T00:00:00.000Z';

export class FakeEnginePort implements EnginePort {
  readonly agents = new Map<string, EngineAgent>();
  readonly workspaces = new Map<string, EngineWorkspace>();
  readonly calls: string[] = [];
  readonly responses: EnginePermissionResponse[] = [];
  epoch = 'epoch-1';
  /** 回答待处理请求以后要不要把它从待处理里去掉（模拟引擎处理掉）。 */
  shouldResolvePermissions = true;
  providers: EngineProvider[] = [];
  private readonly rows = new Map<string, StoredRow[]>();
  private readonly timelineListeners = new Map<string, TimelineListener>();
  private readonly queueListeners = new Map<string, QueueListener>();
  private agentListener: AgentListListener | undefined;
  private workspaceListener: WorkspaceListListener | undefined;

  addWorkspace(id: string, path: string): EngineWorkspace {
    const workspace = { id, workspaceDirectory: path, name: path.split('/').at(-1) ?? path };
    this.workspaces.set(id, workspace);
    this.workspaceListener?.upsert(workspace);
    return workspace;
  }

  putAgent(agent: EngineAgent): void {
    this.agents.set(agent.id, agent);
    this.agentListener?.upsert(agent);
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
    const seq = (rows.at(-1)?.seq ?? 0) + 1;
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

  restoreTimeline(agentId: string): void {
    this.timelineListeners.get(agentId)?.restored();
  }

  replaceTimeline(agentId: string): void {
    this.timelineListeners.get(agentId)?.replaced();
  }

  pushQueue(agentId: string, isHeld: boolean, items: readonly unknown[]): void {
    this.queueListeners.get(agentId)?.(isHeld, items);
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
    message: { readonly messageId: string; readonly text: string },
    activeTurnBehavior: 'interrupt' | 'steer' | 'queue',
  ) {
    this.calls.push(`sendMessage ${agentId} ${activeTurnBehavior} ${message.text}`);
    const isQueued =
      activeTurnBehavior === 'queue' && this.agents.get(agentId)?.status === 'running';
    return { queuedMessageId: isQueued ? message.messageId : undefined };
  }

  async switchProvider(agentId: string, input: Parameters<EnginePort['switchProvider']>[1]) {
    this.calls.push(
      `switchProvider ${agentId} ${input.provider} queue=${String(input.shouldQueue)}`,
    );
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
    if (this.shouldResolvePermissions && agent !== undefined) {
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

  async fetchTimeline(
    agentId: string,
    input: Parameters<EnginePort['fetchTimeline']>[1],
  ): Promise<EngineTimelinePage> {
    this.calls.push(`fetchTimeline ${agentId} ${input.direction} ${input.projection}`);
    const rows = this.rows.get(agentId) ?? [];
    const isStale = input.cursor !== undefined && input.cursor.epoch !== this.epoch;
    const after = input.direction === 'after' && !isStale ? (input.cursor?.seq ?? 0) : 0;
    const selected = rows.filter((row) => row.seq > after);
    const entries = input.projection === 'projected' ? projected(selected) : canonical(selected);
    const last = rows.at(-1);
    return {
      epoch: this.epoch,
      reset: isStale,
      startCursor: selected[0] === undefined ? null : { epoch: this.epoch, seq: selected[0].seq },
      endCursor: last === undefined ? null : { epoch: this.epoch, seq: last.seq },
      hasOlder: false,
      hasNewer: false,
      entries,
    };
  }

  async listProviders(): Promise<EngineProvider[]> {
    return this.providers;
  }

  watchAgents(listener: AgentListListener): EngineWatch {
    this.agentListener = listener;
    listener.snapshot([...this.agents.values()]);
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
}

function toEntry(row: {
  seqStart: number;
  seqEnd: number;
  item: unknown;
  turnId: string | undefined;
}) {
  return {
    provider: 'claude',
    item: row.item,
    turnId: row.turnId,
    timestamp: TIMESTAMP,
    seqStart: row.seqStart,
    seqEnd: row.seqEnd,
  };
}

function canonical(rows: readonly StoredRow[]) {
  return rows.map((row) => toEntry({ ...row, seqStart: row.seq, seqEnd: row.seq }));
}

function projected(rows: readonly StoredRow[]) {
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
  return projection.list().map(toEntry);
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
  };
}
