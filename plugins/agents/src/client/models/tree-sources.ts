import type {
  Agent,
  AgentListLease,
  Context,
  HostId,
  TopicHandle,
  Workspace,
  WorkspaceId,
  WorkspaceListEvent,
} from '@openatelier/sdk';
import { backendOf, type TreeBackend } from './tree-backend.ts';
import { EMPTY_TREE_DATA, projectKeyOf, type TreeData } from './tree-rows.ts';

/** 树要的后台数据此刻的样子：顶上的后台状态，和列表要的对话、目录。 */
export interface TreeSnapshot {
  readonly backend: TreeBackend;
  readonly data: TreeData;
}

type WorkspaceTable = ReadonlyMap<WorkspaceId, Workspace>;

/** 目录列表收到一条增量以后的样子；不改原来的表。 */
export function workspacesAfter(
  workspaces: WorkspaceTable,
  event: WorkspaceListEvent,
): WorkspaceTable {
  const next = new Map(workspaces);
  if (event.kind === 'upsert') {
    next.set(event.workspace.id, event.workspace);
  } else {
    next.delete(event.workspaceId);
  }
  return next;
}

/**
 * 一台 host 上的对话（连同归档了的）和目录拼成树要的数据：没归档的进列表，归档了的给已归档视图；
 * 私有目录里的对话（不带目录的）进「对话」分区。
 */
export function treeDataOf(
  hostId: HostId,
  agents: readonly Agent[],
  workspaces: WorkspaceTable,
): TreeData {
  const namedWorkspaces = Object.fromEntries(
    [...workspaces.values()].map((workspace) => [
      projectKeyOf({ hostId, workspaceId: workspace.id }),
      { name: workspace.name, path: workspace.path },
    ]),
  );
  const chatWorkspaceKeys = [...workspaces.values()]
    .filter((workspace) => workspace.kind === 'private')
    .map((workspace) => projectKeyOf({ hostId, workspaceId: workspace.id }));
  const withHost = (agent: Agent) => ({ hostId, agent });
  return {
    conversations: agents.filter((agent) => agent.archivedAt === null).map(withHost),
    archived: agents.filter((agent) => agent.archivedAt !== null).map(withHost),
    workspaces: namedWorkspaces,
    chatWorkspaceKeys,
  };
}

/**
 * 树的数据来源：本机 host 的连接，和它上面带归档的对话列表、整台 host 的目录列表。本机 host 第一次报出 hostId
 * 时才订列表和目录；任何一样变了就把新的样子交给 `onChange`。断开以后列表保留上次的内容（来自共享的对话列表）。
 */
class TreeSources {
  private readonly ctx: Context;
  private readonly onChange: (snapshot: TreeSnapshot) => void;
  private hostId: HostId | null = null;
  private list: AgentListLease | undefined;
  private stopListWatch: (() => void) | undefined;
  private workspaceWatch: TopicHandle | undefined;
  private workspaces: WorkspaceTable = new Map();
  private readonly stopListening: () => void;

  constructor(ctx: Context, onChange: (snapshot: TreeSnapshot) => void) {
    this.ctx = ctx;
    this.onChange = onChange;
    this.stopListening = ctx.hosts.subscribe(() => this.syncHost());
    this.syncHost();
  }

  close(): void {
    this.stopListening();
    this.stopListWatch?.();
    this.list?.release();
    this.workspaceWatch?.close();
  }

  private syncHost(): void {
    const localHostId = this.ctx.hosts.local()?.hostId ?? null;
    if (this.hostId === null && localHostId !== null) {
      this.connect(localHostId);
    }
    this.emit();
  }

  private connect(hostId: HostId): void {
    this.hostId = hostId;
    // 带归档的那一份：没归档的、归档了的都在里面，一条订阅够用
    this.list = this.ctx.conversations.list(hostId, { shouldIncludeArchived: true });
    this.stopListWatch = this.list.subscribe(() => this.emit());
    this.workspaceWatch = this.ctx.workspaces.watch(
      'list',
      { hostId },
      {
        onOpening: ({ data }) => {
          this.workspaces = new Map(data.items.map((workspace) => [workspace.id, workspace]));
          this.emit();
        },
        onEvent: (event) => {
          this.workspaces = workspacesAfter(this.workspaces, event);
          this.emit();
        },
      },
    );
  }

  private emit(): void {
    const view = this.list?.current();
    const backend = backendOf(this.ctx.hosts.local(), view?.isLoaded ?? false);
    const data =
      this.hostId === null || view === undefined
        ? EMPTY_TREE_DATA
        : treeDataOf(this.hostId, view.agents, this.workspaces);
    this.onChange({ backend, data });
  }
}

/** 接上树的数据来源，见 {@link TreeSources}；返回断开的函数：放掉对话列表、退订目录和连接。 */
export function connectTreeSources(
  ctx: Context,
  onChange: (snapshot: TreeSnapshot) => void,
): () => void {
  const sources = new TreeSources(ctx, onChange);
  return () => sources.close();
}
