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
import type { TimelineFeedSubscriber } from './timeline-feed.ts';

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

function agentMethods(source: SessionSource): ServiceImplementation<AgentsContract>['methods'] {
  return {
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
    listProviders: async () => ({ providers: await requireSession(source).listProviders() }),
    listCommands: async ({ agentId }) => ({
      commands: await requireSession(source).listCommands(agentId),
    }),
    listDraftCommands: async (input) => ({
      commands: await requireSession(source).listDraftCommands(input),
    }),
  };
}

function agentTopics(source: SessionSource): ServiceImplementation<AgentsContract>['topics'] {
  return {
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
    timeline: async ({ agentId }, { cursor }, sink) =>
      subscribeTimeline(source, agentId, { cursor, sink }),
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

async function subscribeTimeline(
  source: SessionSource,
  agentId: string,
  request: {
    readonly cursor: Cursor | undefined;
    readonly sink: TopicSink<AgentsContract['topics']['timeline']>;
  },
) {
  const session = requireSession(source);
  await session.getAgent(agentId);
  const feed = await session.timelines.acquire(agentId);
  const subscriber: TimelineFeedSubscriber = {
    push: (item, position) => request.sink.push({ kind: 'item', item }, position),
    refresh: (item) => request.sink.refresh({ kind: 'item', item }),
    retire: (fromSeq, position) => request.sink.push({ kind: 'retire', fromSeq }, position),
    reset: () => request.sink.reset(),
  };
  const opening = await feed.subscribe(request.cursor, subscriber);
  const dispose = () => {
    feed.unsubscribe(subscriber);
    void session.timelines.releaseIfIdle(agentId);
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
