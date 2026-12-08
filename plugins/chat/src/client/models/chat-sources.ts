import type {
  Agent,
  ConversationKey,
  Context,
  ProviderInfo,
  Workspace,
  WorkspaceId,
} from '@openatelier/sdk';

/** agent对话框从模型外面拿的、跟这个对话本身无关的数据：CLI 列表、这台 host 上的目录和对话。 */
export interface ChatSources {
  readonly providers: readonly ProviderInfo[] | null;
  readonly workspaces: readonly Workspace[];
  /** 这台 host 的主目录，路径里写成 `~`；还没取到时为 `null`。 */
  readonly homePath: string | null;
  /** 这台 host 上没归档的对话：算「上次用的 CLI」、草稿默认放在哪个目录。 */
  readonly recentAgents: readonly Agent[];
}

/** 还什么都没拿到时。 */
export const EMPTY_SOURCES: ChatSources = {
  providers: null,
  workspaces: [],
  homePath: null,
  recentAgents: [],
};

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

/** 向这台 host 取一样东西：在线才取，上一次还没回来时不重复取；没取到记日志。 */
function createHostFetch(
  ctx: Context,
  key: ConversationKey,
  wanted: { readonly name: string; readonly fetch: () => Promise<void> },
): () => void {
  let isFetching = false;
  return () => {
    if (isFetching || ctx.hosts.get(key.hostId)?.state !== 'online') {
      return;
    }
    isFetching = true;
    wanted
      .fetch()
      .catch((error: unknown) => ctx.logger('chat').warn(`${wanted.name}没取到`, error))
      .finally(() => {
        isFetching = false;
      });
  };
}

/**
 * 接上 agent对话框要的外部数据：CLI 列表（这台 host 一上线就取一次，没取到下次上线再取）、目录列表、对话列表。
 * 任何一样变了都交出新的整份。
 */
export function watchChatSources(
  ctx: Context,
  key: ConversationKey,
  onChange: (sources: ChatSources) => void,
): ChatSourcesHandle {
  let sources = EMPTY_SOURCES;
  const update = (patch: Partial<ChatSources>) => {
    sources = { ...sources, ...patch };
    onChange(sources);
  };
  // 取不到时选择器显示「加载中」，下次连上再取
  const fetchProviders = createHostFetch(ctx, key, {
    name: 'CLI 列表',
    fetch: async () => {
      const { providers } = await ctx.agents.call('listProviders', { hostId: key.hostId });
      update({ providers });
    },
  });
  // 取不到只是路径写全，不影响用
  const fetchHomePath = createHostFetch(ctx, key, {
    name: '主目录',
    fetch: async () => {
      const { favorites } = await ctx.fs.call('places', { hostId: key.hostId });
      update({ homePath: favorites.find((place) => place.kind === 'home')?.path ?? null });
    },
  });
  const fetchMissing = () => {
    if (sources.providers === null) {
      fetchProviders();
    }
    if (sources.homePath === null) {
      fetchHomePath();
    }
  };
  const agentList = ctx.conversations.list(key.hostId, { shouldIncludeArchived: false });
  const readAgents = () => update({ recentAgents: agentList.current().agents });
  const stopAgents = agentList.subscribe(readAgents);
  const stopHosts = ctx.hosts.subscribe(fetchMissing);
  const stopWorkspaces = watchWorkspaces(ctx, key, (workspaces) => update({ workspaces }));
  readAgents();
  fetchMissing();
  return {
    refreshProviders: fetchProviders,
    stop: () => {
      stopAgents();
      agentList.release();
      stopHosts();
      stopWorkspaces();
    },
  };
}
