import {
  RemoteError,
  type Agent,
  type agentsContract,
  type Cursor,
  type ServiceImplementation,
  type TopicSink,
  type Workspace,
  type workspacesContract,
  type z,
} from '@openatelier/sdk';
import type { EngineSession } from './engine-session.ts';
import type { TimelineFeed, TimelineFeedSubscriber } from './timeline-feed.ts';

type AgentsContract = typeof agentsContract;
type WorkspacesContract = typeof workspacesContract;
type AgentListFilter = NonNullable<z.output<AgentsContract['topics']['list']['args']>['filter']>;

/** 当前连着的引擎会话；引擎没起来、重启中时没有。 */
export interface SessionSource {
  current(): EngineSession | undefined;
}

function requireSession(source: SessionSource): EngineSession {
  const session = source.current();
  if (session === undefined) {
    throw new RemoteError({ code: 'UNAVAILABLE', message: '对话服务还没准备好' });
  }
  return session;
}

// 照引擎：默认不列已归档的
function matchesAgentFilter(filter: AgentListFilter = {}): (agent: Agent) => boolean {
  const shouldIncludeArchived = filter.includeArchived === true;
  return (agent) => agent.archivedAt === null || shouldIncludeArchived;
}

type AgentMethods = ServiceImplementation<AgentsContract>['methods'];

// 随消息带的附件从哪来：交给引擎存的文件、分叉取来的一段历史
function attachmentMethods(
  source: SessionSource,
): Pick<AgentMethods, 'uploadAttachment' | 'readUpload' | 'forkContext'> {
  return {
    uploadAttachment: async (input) => ({
      attachment: await requireSession(source).uploadAttachment(input.source),
    }),
    readUpload: async ({ path }) => requireSession(source).readUpload(path),
    forkContext: async ({ agentId, boundary }) => ({
      attachment: await requireSession(source).forkContext(agentId, boundary),
    }),
  };
}

function agentMethods(source: SessionSource): AgentMethods {
  return {
    ...attachmentMethods(source),
    get: async ({ agentId }) => requireSession(source).getAgent(agentId),
    create: async ({ message, ...input }) =>
      requireSession(source).createAgent({ ...input, message }),
    send: async ({ agentId, message, activeTurnBehavior }) =>
      requireSession(source).send(agentId, message, activeTurnBehavior),
    switchProvider: async ({ agentId, message, activeTurnBehavior, ...choice }) =>
      requireSession(source).switchProvider(agentId, {
        ...choice,
        message,
        shouldQueue: activeTurnBehavior === 'queue',
      }),
    cancel: async ({ agentId }) => {
      await requireSession(source).cancel(agentId);
      return {};
    },
    respond: async ({ agentId, requestId, response }) => {
      await requireSession(source).respond(agentId, requestId, response);
      return {};
    },
    archive: async ({ agentId }) => ({ archivedAt: await requireSession(source).archive(agentId) }),
    unarchive: async ({ agentId }) => requireSession(source).unarchive(agentId),
    rename: async ({ agentId, title }) => {
      await requireSession(source).rename(agentId, title);
      return {};
    },
    applyConfig: async ({ agentId, ...input }) =>
      requireSession(source).applyConfig(agentId, input),
    clearAttention: async ({ agentId }) => {
      await requireSession(source).clearAttention(agentId);
      return {};
    },
    reload: async ({ agentId }) => requireSession(source).reload(agentId),
    withdrawQueued: async ({ agentId, messageId }) => ({
      item: await requireSession(source).withdrawQueued(agentId, messageId),
    }),
    promoteQueued: async ({ agentId, messageId, activeTurnBehavior }) => {
      await requireSession(source).promoteQueued(agentId, messageId, activeTurnBehavior);
      return {};
    },
    rewind: async ({ agentId, messageId, mode }) => {
      await requireSession(source).rewind(agentId, { messageId, mode });
      return {};
    },
    stopBackgroundWork: async ({ agentId, itemId }) => {
      await requireSession(source).stopBackgroundWork(agentId, itemId);
      return {};
    },
    fetchTimeline: async ({ agentId, ...input }) =>
      requireSession(source).fetchTimeline(agentId, input),
    fetchSubagentTimeline: async ({ agentId, subagentId, ...input }) =>
      requireSession(source).fetchSubagentTimeline({ agentId, subagentId }, input),
    listProviders: async () => ({ providers: await requireSession(source).listProviders() }),
    ...commandMethods(source),
  };
}

// 输入框打 / 时要的两样：问已有的对话，或者按草稿的选择临时起一次 CLI
function commandMethods(
  source: SessionSource,
): Pick<AgentMethods, 'listCommands' | 'listDraftCommands'> {
  return {
    listCommands: async ({ agentId }) => ({
      commands: await requireSession(source).listCommands(agentId),
    }),
    listDraftCommands: async (input) => ({
      commands: await requireSession(source).listDraftCommands(input),
    }),
  };
}

type AgentTopics = ServiceImplementation<AgentsContract>['topics'];

// 子 agent 的两个话题：一个对话的子 agent 列表，和一个子 agent 自己的过程（跟对话的条目流共用同一套）
function subagentTopics(
  source: SessionSource,
): Pick<AgentTopics, 'subagents' | 'subagentTimeline'> {
  return {
    subagents: async ({ agentId }, _request, sink) => {
      const session = requireSession(source);
      await session.getAgent(agentId);
      const subscriber = (event: z.output<AgentsContract['topics']['subagents']['event']>) =>
        sink.push(event);
      const data = await session.subagents.subscribe(agentId, subscriber);
      const dispose = () => session.subagents.unsubscribe(agentId, subscriber);
      return { opening: { mode: 'snapshot', data }, dispose };
    },
    subagentTimeline: async (ref, { cursor }, sink) => {
      const session = requireSession(source);
      await session.requireSubagent(ref);
      const feed = await session.subagentTimelines.acquire(ref);
      const release = () => void session.subagentTimelines.releaseIfIdle(ref);
      return subscribeToFeed({ feed, release }, { cursor, sink });
    },
  };
}

function agentTopics(source: SessionSource): AgentTopics {
  return {
    ...subagentTopics(source),
    list: async ({ filter }, _request, sink) => {
      const session = requireSession(source);
      const matches = matchesAgentFilter(filter);
      const dispose = session.agents.subscribe(matches, {
        upsert: (agent) => sink.push({ kind: 'upsert', agent }),
        remove: (agentId) => sink.push({ kind: 'remove', agentId }),
      });
      const data = { items: session.agents.filter(matches) };
      return { opening: { mode: 'snapshot', data }, dispose };
    },
    timeline: async ({ agentId }, { cursor }, sink) => {
      const session = requireSession(source);
      await session.getAgent(agentId);
      const feed = await session.timelines.acquire(agentId);
      const release = () => void session.timelines.releaseIfIdle(agentId);
      return subscribeToFeed({ feed, release }, { cursor, sink });
    },
    queue: async ({ agentId }, _request, sink) => {
      const session = requireSession(source);
      await session.getAgent(agentId);
      const feed = await session.queues.acquire(agentId);
      const subscriber = (state: z.output<AgentsContract['topics']['queue']['event']>) =>
        sink.push(state);
      const data = feed.subscribe(subscriber);
      const dispose = () => {
        feed.unsubscribe(subscriber);
        void session.queues.releaseIfIdle(agentId);
      };
      return { opening: { mode: 'snapshot', data }, dispose };
    },
    backgroundWork: async ({ agentId }, _request, sink) => {
      const session = requireSession(source);
      await session.getAgent(agentId);
      const subscriber = (state: z.output<AgentsContract['topics']['backgroundWork']['event']>) =>
        sink.push(state);
      const data = await session.backgroundWork.subscribe(agentId, subscriber);
      const dispose = () => session.backgroundWork.unsubscribe(agentId, subscriber);
      return { opening: { mode: 'snapshot', data }, dispose };
    },
  };
}

/** 池里借来的一份条目流，和订阅方走了以后怎么还。 */
interface FeedLease {
  readonly feed: TimelineFeed;
  release(): void;
}

// 把一个订阅方接到一份条目流上（对话的，或者子 agent 的过程）
async function subscribeToFeed(
  lease: FeedLease,
  request: {
    readonly cursor: Cursor | undefined;
    readonly sink: TopicSink<AgentsContract['topics']['timeline']>;
  },
) {
  const { feed } = lease;
  const subscriber: TimelineFeedSubscriber = {
    push: (item, position) => request.sink.push({ kind: 'item', item }, position),
    refresh: (item) => request.sink.refresh({ kind: 'item', item }),
    retire: (fromSeq, position) => request.sink.push({ kind: 'retire', fromSeq }, position),
    reset: () => request.sink.reset(),
  };
  const opening = await feed.subscribe(request.cursor, subscriber);
  const dispose = () => {
    feed.unsubscribe(subscriber);
    lease.release();
  };
  return {
    opening: {
      mode: opening.mode,
      ...(opening.reason === undefined ? {} : { reason: opening.reason }),
      data: opening.page,
      position: opening.position,
    },
    dispose,
  };
}

/** 对话服务的实现：每个方法、话题交给当前的引擎会话；引擎没连着时回 `UNAVAILABLE`。 */
export function agentsImplementation(source: SessionSource): ServiceImplementation<AgentsContract> {
  return { methods: agentMethods(source), topics: agentTopics(source) };
}

/** 目录服务的实现。 */
export function workspacesImplementation(
  source: SessionSource,
): ServiceImplementation<WorkspacesContract> {
  return {
    methods: {
      open: async ({ path }) => requireSession(source).openWorkspace(path),
      searchFiles: async ({ workspaceId, ...input }) => ({
        items: await requireSession(source).searchFiles(workspaceId, input),
      }),
    },
    topics: {
      list: async ({ ids }, _request, sink) => {
        const session = requireSession(source);
        const matches = (workspace: Workspace) => ids?.includes(workspace.id) ?? true;
        const dispose = session.workspaces.subscribe(matches, {
          upsert: (workspace) => sink.push({ kind: 'upsert', workspace }),
          remove: (workspaceId) => sink.push({ kind: 'remove', workspaceId }),
        });
        const data = { items: session.workspaces.filter(matches) };
        return { opening: { mode: 'snapshot', data }, dispose };
      },
    },
  };
}
