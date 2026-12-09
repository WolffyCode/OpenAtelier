import {
  agentIdSchema,
  z,
  type agentsContract,
  type AgentId,
  type fsContract,
  type AgentListView,
  type ConversationKey,
  type HostConnectionInfo,
  type HostConnections,
  type HostId,
  type NewDraftInput,
  type RpcOutput,
  type ServiceProxy,
  type SharedConversations,
  type TimelinePage,
  type Workspace,
  type workspacesContract,
} from '@openatelier/sdk';

import { emptyConversationOf } from '@openatelier/testkit';
import { loadedAgent } from './test-agents.ts';

// 单测用的假服务：只做 agent对话树模型用得到的那几样，别的方法调到就报错，免得测试悄悄依赖了没模拟的行为

function unused(name: string): () => never {
  return () => {
    throw new Error(`这个测试没有模拟 ${name}`);
  };
}

/** 测试里本机 host 的地址。 */
const LOCAL_ADDRESS = 'ws://local/ws';

/**
 * 假的到各台 host 的连接：只有一台本机 host；`set` 改它此刻的样子并通知订阅者，`retried` 记下点过几次立即重试，
 * `subscribers` 是还在听的订阅数。
 */
export function fakeLocalHost(hostId: HostId | null): {
  readonly service: HostConnections;
  readonly retried: string[];
  set(patch: Partial<HostConnectionInfo>): void;
  subscribers(): number;
} {
  let info: HostConnectionInfo = {
    address: LOCAL_ADDRESS,
    hostId,
    state: hostId === null ? 'connecting' : 'online',
    isLocal: true,
    nextRetryAt: null,
    hostEpoch: null,
    hostVersion: null,
    services: {},
    plugins: null,
    pluginApi: null,
    safeMode: null,
    rejection: null,
  };
  const listeners = new Set<() => void>();
  const retried: string[] = [];
  const service: HostConnections = {
    add: unused('hosts.add'),
    get: (id) => (id === info.hostId ? info : undefined),
    byAddress: (address) => (address === info.address ? info : undefined),
    local: () => info,
    whenOnline: unused('hosts.whenOnline'),
    list: () => [info],
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    retryNow: (address) => {
      retried.push(address);
    },
    proxy: unused('hosts.proxy'),
  };
  return {
    service,
    retried,
    set: (patch) => {
      info = { ...info, ...patch };
      for (const listener of listeners) {
        listener();
      }
    },
    subscribers: () => listeners.size,
  };
}

// 草稿的对话 id 按序号拼一个合格的 UUID，跟 test-agents 的对话用不同的段，不会撞
const DRAFT_ID_BASE = 900_000_000_000;

// 树和列表的测试用不到的那些：调到就报错
const UNUSED_CONVERSATION_METHODS = {
  setDraft: unused('conversations.setDraft'),
  stageSwitch: unused('conversations.stageSwitch'),
  send: unused('conversations.send'),
  loadOlder: unused('conversations.loadOlder'),
  stopBackgroundWork: unused('conversations.stopBackgroundWork'),
  rewind: unused('conversations.rewind'),
  watchSubagent: unused('conversations.watchSubagent'),
  attach: unused('conversations.attach'),
} satisfies Partial<SharedConversations>;

/** 假的共享对话列表：测试经 `setList` 换，变了通知订阅方；记着还没放手的引用数和还在听的订阅数。 */
function fakeConversationList(): {
  readonly list: SharedConversations['list'];
  setList(view: AgentListView): void;
  listLeases(): number;
  listSubscribers(): number;
} {
  let listView: AgentListView = { isLoaded: false, agents: [] };
  let openLeases = 0;
  const listeners = new Set<() => void>();
  return {
    list: () => {
      openLeases += 1;
      return {
        current: () => listView,
        subscribe: (listener) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
        release: () => {
          openLeases -= 1;
        },
      };
    },
    setList: (view) => {
      listView = view;
      for (const listener of listeners) {
        listener();
      }
    },
    listLeases: () => openLeases,
    listSubscribers: () => listeners.size,
  };
}

/**
 * 假的一个个对话：照共享对话数据，刚拿着（`acquire`）时还没取到对话本身，过一会儿才到并通知订阅方；
 * `missing` 里的对话取不到，变成 `missing`。
 */
function fakeConversationRecords(missing: readonly AgentId[]): Pick<
  SharedConversations,
  'get' | 'subscribe'
> & {
  readonly load: (key: ConversationKey) => void;
} {
  const loadedIds = new Set<AgentId>();
  const listeners = new Map<AgentId, Set<() => void>>();
  return {
    load: (key) => {
      void Promise.resolve().then(() => {
        loadedIds.add(key.agentId);
        for (const listener of listeners.get(key.agentId) ?? []) {
          listener();
        }
      });
    },
    get: (key) => {
      const isMissing = missing.includes(key.agentId) && loadedIds.has(key.agentId);
      const isLoaded = loadedIds.has(key.agentId) && !isMissing;
      return {
        ...emptyConversationOf(key),
        phase: isMissing ? 'missing' : 'live',
        agent: isLoaded ? loadedAgent(key.agentId) : null,
      };
    },
    subscribe: (key, listener) => {
      const own = listeners.get(key.agentId) ?? new Set();
      own.add(listener);
      listeners.set(key.agentId, own);
      return () => own.delete(listener);
    },
  };
}

/**
 * 假的共享对话数据：记下建了哪些草稿、从哪些对话分了叉、哪些引用放了手；对话列表由测试经 `setList` 换，变了通知订阅方。
 * `listLeases` 是还没放手的列表引用数，`listSubscribers` 是还在听的订阅数。给了 `forkFailure` 时分叉都失败；`missing` 见 {@link fakeConversationRecords}。
 */
export function fakeConversations(
  options: { readonly forkFailure?: Error; readonly missing?: readonly AgentId[] } = {},
): {
  readonly service: SharedConversations;
  readonly drafts: NewDraftInput[];
  readonly forked: ConversationKey[];
  readonly forkDrafts: ConversationKey[];
  readonly releasedKeys: ConversationKey[];
  setList(view: AgentListView): void;
  listLeases(): number;
  listSubscribers(): number;
} {
  const drafts: NewDraftInput[] = [];
  const forked: ConversationKey[] = [];
  const forkDrafts: ConversationKey[] = [];
  const releasedKeys: ConversationKey[] = [];
  const { list, ...listControls } = fakeConversationList();
  const { load, ...records } = fakeConversationRecords(options.missing ?? []);
  const leaseOf = (key: ConversationKey) => ({ key, release: () => releasedKeys.push(key) });
  const nextDraftKey = (hostId: HostId): ConversationKey => {
    const count = drafts.length + forkDrafts.length + 1;
    const agentId = agentIdSchema.parse(`00000000-0000-4000-8000-${String(DRAFT_ID_BASE + count)}`);
    return { hostId, agentId };
  };
  const service: SharedConversations = {
    createDraft: (input) => {
      const key = nextDraftKey(input.hostId);
      drafts.push(input);
      return leaseOf(key);
    },
    acquire: (key) => {
      load(key);
      return leaseOf(key);
    },
    ...records,
    fork: async (key) => {
      // 照共享对话数据：还没取到对话本身时分不了叉
      if (records.get(key)?.agent === null) {
        throw new Error('对话还没拿到，分不了叉');
      }
      forked.push(key);
      if (options.forkFailure !== undefined) {
        throw options.forkFailure;
      }
      const draftKey = nextDraftKey(key.hostId);
      forkDrafts.push(draftKey);
      return leaseOf(draftKey);
    },
    ...UNUSED_CONVERSATION_METHODS,
    list,
  };
  return { service, drafts, forked, forkDrafts, releasedKeys, ...listControls };
}

type WorkspaceMethods = (typeof workspacesContract)['methods'];
type AgentMethods = (typeof agentsContract)['methods'];

/**
 * 假的目录服务代理：`open` 不管给什么路径都回 `opened`（没给时调到就报错）；订目录列表时什么都不推，
 * 只记还有几条订阅没退。
 */
export function fakeWorkspaces(opened?: Workspace): {
  readonly service: ServiceProxy<typeof workspacesContract>;
  openWatches(): number;
} {
  let watches = 0;
  const service: ServiceProxy<typeof workspacesContract> = {
    call: async (method) => {
      const outputs: {
        readonly [Name in keyof WorkspaceMethods]?: RpcOutput<WorkspaceMethods[Name]>;
      } = opened === undefined ? {} : { open: opened };
      return outputs[method] ?? unused(`workspaces.${method}`)();
    },
    watch: () => {
      watches += 1;
      let isClosed = false;
      return {
        cursor: () => undefined,
        close: () => {
          watches -= isClosed ? 0 : 1;
          isClosed = true;
        },
      };
    },
  };
  return { service, openWatches: () => watches };
}

type FsMethods = (typeof fsContract)['methods'];

// 建出来的文件：路径是目录加名字，别的树不看
function createdFileOf(input: unknown): RpcOutput<FsMethods['createFile']> {
  const { parent, name } = z.object({ parent: z.string(), name: z.string() }).parse(input);
  const path = `${parent}/${name}`;
  return {
    name,
    path,
    kind: 'file',
    size: 0,
    mtime: '2026-12-09T01:00:00.000Z',
    hidden: false,
    readable: true,
  };
}

/**
 * 假的文件服务代理：有 `reveal` 和 `createFile`（需求 0160，回建在「目录/名字」的那一项），按先后记下方法和给的
 * （连同 host）；给了 `failure` 时都失败。
 */
export function fakeFs(failure?: Error): {
  readonly service: ServiceProxy<typeof fsContract>;
  readonly calls: { readonly method: string; readonly input: unknown }[];
} {
  const calls: { readonly method: string; readonly input: unknown }[] = [];
  const outputs: {
    readonly [Name in keyof FsMethods]?: (input: unknown) => RpcOutput<FsMethods[Name]>;
  } = {
    reveal: () => ({}),
    createFile: createdFileOf,
  };
  const service: ServiceProxy<typeof fsContract> = {
    call: async (method, input) => {
      const answer = outputs[method] ?? unused(`fs.${method}`);
      calls.push({ method, input });
      if (failure !== undefined) {
        throw failure;
      }
      return answer(input);
    },
    watch: unused('fs.watch'),
  };
  return { service, calls };
}

/**
 * 一段对话的历史（需求 0160），按先后分好页：`tail` 回最后一页，`before` 回带来的游标那一页的前一页。
 * 页的 `start` 当游标用，各页要不一样。
 */
function timelineAnswer(pages: readonly TimelinePage[], input: unknown): TimelinePage {
  const { direction, cursor } = z
    .object({ direction: z.string(), cursor: z.unknown().optional() })
    .parse(input);
  const index =
    direction === 'tail'
      ? pages.length - 1
      : pages.findIndex((page) => JSON.stringify(page.start) === JSON.stringify(cursor)) - 1;
  const page = pages[index];
  if (page === undefined) {
    throw new Error(`这段历史里没有这一页：${JSON.stringify(input)}`);
  }
  return page;
}

/** agent对话树会调的那几个对话服务的方法。 */
type TreeAgentMethod =
  'cancel' | 'rename' | 'archive' | 'unarchive' | 'clearAttention' | 'markUnread' | 'fetchTimeline';

/** 恢复归档时后台交回的对话：树不看它，只要形状对。 */
const UNARCHIVED_AGENT_ID = agentIdSchema.parse('00000000-0000-4000-8000-0000000000ff');

/**
 * 假的 `ctx.agents`：按顺序记下每次调用；`failures` 里有的方法抛那个错，其余回后台会回的样子。agent对话树不调的方法调到就报错。
 */
export function fakeAgents(
  failures: Partial<Record<TreeAgentMethod, Error>> = {},
  timeline: readonly TimelinePage[] = [],
): {
  readonly proxy: ServiceProxy<typeof agentsContract>;
  readonly calls: { readonly method: string; readonly input: unknown }[];
} {
  const calls: { readonly method: string; readonly input: unknown }[] = [];
  const answers: {
    readonly [Name in TreeAgentMethod]: (input: unknown) => RpcOutput<AgentMethods[Name]>;
  } = {
    cancel: () => ({}),
    rename: () => ({}),
    archive: () => ({ archivedAt: '2026-12-05T12:00:00Z' }),
    unarchive: () => loadedAgent(UNARCHIVED_AGENT_ID),
    clearAttention: () => ({}),
    markUnread: () => ({}),
    fetchTimeline: (input) => timelineAnswer(timeline, input),
  };
  const isTreeMethod = (method: string): method is TreeAgentMethod =>
    Object.hasOwn(answers, method);
  const proxy: ServiceProxy<typeof agentsContract> = {
    call: (method, input) => {
      calls.push({ method, input });
      if (!isTreeMethod(method)) {
        return Promise.reject(new Error(`这个测试没有模拟 agents.${method}`));
      }
      const failure = failures[method];
      return failure === undefined
        ? Promise.resolve(answers[method](input))
        : Promise.reject(failure);
    },
    watch: unused('agents.watch'),
  };
  return { proxy, calls };
}
