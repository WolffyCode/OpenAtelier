import type {
  Agent,
  ConversationKey,
  Context,
  ProviderInfo,
  Workspace,
  WorkspaceId,
} from '@openatelier/sdk';

/** 对话卡从模型外面拿的、跟这个对话本身无关的数据：CLI 列表、这台 host 上的目录和对话。 */
export interface ChatSources {
  readonly providers: readonly ProviderInfo[] | null;
  readonly workspaces: readonly Workspace[];
  /** 这台 host 上没归档的对话：算「上次用的 CLI」、草稿默认放在哪个目录。 */
  readonly recentAgents: readonly Agent[];
}

/** 还什么都没拿到时。 */
export const EMPTY_SOURCES: ChatSources = { providers: null, workspaces: [], recentAgents: [] };

function sortedByName(workspaces: Iterable<Workspace>): Workspace[] {
  return [...workspaces].toSorted((left, right) => left.name.localeCompare(right.name));
}

/**
 * 订这台 host 上的目录列表：开场是整份，之后一条条增量；变了就交出排好的整份。返回退订的函数。
 */
function watchWorkspaces(
  ctx: Context,
  key: ConversationKey,
  onChange: (workspaces: Workspace[]) => void,
): () => void {
  const byId = new Map<WorkspaceId, Workspace>();
  const handle = ctx.workspaces.watch(
    'list',
    { hostId: key.hostId },
    {
      onOpening: (opening) => {
        byId.clear();
        opening.data.items.forEach((workspace) => byId.set(workspace.id, workspace));
        onChange(sortedByName(byId.values()));
      },
      onEvent: (event) => {
        if (event.kind === 'upsert') {
          byId.set(event.workspace.id, event.workspace);
        } else {
          byId.delete(event.workspaceId);
        }
        onChange(sortedByName(byId.values()));
      },
    },
  );
  return () => handle.close();
}

/** 接上的外部数据：重新取一次 CLI 列表、全部放下。 */
export interface ChatSourcesHandle {
  /** 重新取 CLI 列表：CLI 还在加载（刚启动时探测没做完）时，界面隔一会儿叫一次。 */
  refreshProviders(): void;
  stop(): void;
}

/**
 * 接上对话卡要的外部数据：CLI 列表（这台 host 一上线就取一次，没取到下次上线再取）、目录列表、对话列表。
 * 任何一样变了都交出新的整份。
 */
export function watchChatSources(
  ctx: Context,
  key: ConversationKey,
  onChange: (sources: ChatSources) => void,
): ChatSourcesHandle {
  let sources = EMPTY_SOURCES;
  let isFetchingProviders = false;
  const update = (patch: Partial<ChatSources>) => {
    sources = { ...sources, ...patch };
    onChange(sources);
  };
  const fetchProviders = (isRefresh: boolean) => {
    const isOnline = ctx.hosts.get(key.hostId)?.state === 'online';
    const hasProviders = sources.providers !== null && !isRefresh;
    if (!isOnline || isFetchingProviders || hasProviders) {
      return;
    }
    isFetchingProviders = true;
    ctx.agents
      .call('listProviders', { hostId: key.hostId })
      .then((result) => update({ providers: result.providers }))
      .catch((error: unknown) => {
        // 取不到时选择器显示「加载中」，下次连上再取；原因记进日志
        ctx.logger('chat').warn('取 CLI 列表失败', error);
      })
      .finally(() => {
        isFetchingProviders = false;
      });
  };
  const agentList = ctx.conversations.list(key.hostId, { shouldIncludeArchived: false });
  const readAgents = () => update({ recentAgents: agentList.current().agents });
  const stopAgents = agentList.subscribe(readAgents);
  const stopHosts = ctx.hosts.subscribe(() => fetchProviders(false));
  const stopWorkspaces = watchWorkspaces(ctx, key, (workspaces) => update({ workspaces }));
  readAgents();
  fetchProviders(false);
  return {
    refreshProviders: () => fetchProviders(true),
    stop: () => {
      stopAgents();
      agentList.release();
      stopHosts();
      stopWorkspaces();
    },
  };
}
