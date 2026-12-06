import {
  agentIdSchema,
  type AgentListView,
  type ConversationKey,
  type FilePicker,
  type HostConnectionInfo,
  type HostConnections,
  type HostId,
  type NewDraftInput,
  type PickOptions,
  type PickResult,
  type RpcOutput,
  type ServiceProxy,
  type SharedConversations,
  type Workspace,
  type workspacesContract,
} from '@openatelier/sdk';

// 单测用的假服务：只做树卡模型用得到的那几样，别的方法调到就报错，免得测试悄悄依赖了没模拟的行为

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
  acquire: unused('conversations.acquire'),
  get: unused('conversations.get'),
  subscribe: unused('conversations.subscribe'),
  setDraft: unused('conversations.setDraft'),
  stageSwitch: unused('conversations.stageSwitch'),
  send: unused('conversations.send'),
  loadOlder: unused('conversations.loadOlder'),
  stopBackgroundWork: unused('conversations.stopBackgroundWork'),
  rewind: unused('conversations.rewind'),
  watchSubagent: unused('conversations.watchSubagent'),
  fork: unused('conversations.fork'),
  attach: unused('conversations.attach'),
} satisfies Partial<SharedConversations>;

/**
 * 假的共享对话数据：记下建了哪些草稿、哪些引用放了手；对话列表由测试经 `setList` 换，变了通知订阅方。
 * `listLeases` 是还没放手的列表引用数，`listSubscribers` 是还在听的订阅数。
 */
export function fakeConversations(): {
  readonly service: SharedConversations;
  readonly drafts: NewDraftInput[];
  readonly releasedKeys: ConversationKey[];
  setList(view: AgentListView): void;
  listLeases(): number;
  listSubscribers(): number;
} {
  const drafts: NewDraftInput[] = [];
  const releasedKeys: ConversationKey[] = [];
  let listView: AgentListView = { isLoaded: false, agents: [] };
  let openLeases = 0;
  const listeners = new Set<() => void>();
  const service: SharedConversations = {
    createDraft: (input) => {
      drafts.push(input);
      const agentId = agentIdSchema.parse(
        `00000000-0000-4000-8000-${String(DRAFT_ID_BASE + drafts.length)}`,
      );
      const key = { hostId: input.hostId, agentId };
      return { key, release: () => releasedKeys.push(key) };
    },
    ...UNUSED_CONVERSATION_METHODS,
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
  };
  return {
    service,
    drafts,
    releasedKeys,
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

type WorkspaceMethods = (typeof workspacesContract)['methods'];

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

/** 假的文件选择器：记下每次弹出时给的选项，交回测试定好的结果（`null` 是用户取消）。 */
export function fakeFilePicker(result: PickResult | null): {
  readonly service: FilePicker;
  readonly picks: PickOptions[];
} {
  const picks: PickOptions[] = [];
  const service: FilePicker = {
    pick: (options) => {
      picks.push(options);
      return Promise.resolve(result);
    },
  };
  return { service, picks };
}
