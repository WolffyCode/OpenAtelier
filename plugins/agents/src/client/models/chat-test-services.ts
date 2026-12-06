import {
  type agentsContract,
  type workspacesContract,
  type AgentListLease,
  type Conversation,
  type ConversationDraft,
  type ConversationKey,
  type ConversationLease,
  type HostConnectionInfo,
  type HostConnections,
  type ProviderChoice,
  type RpcOutput,
  type SendResult,
  type ServiceProxy,
  type SharedConversations,
  type TopicHandle,
  type Agent,
} from '@openatelier/sdk';
import { agentOf, TEST_HOST } from './chat-test-data.ts';

// 对话卡模型单测用的假服务：只做对话卡用到的那几样，记下调用，状态由测试推

type AgentMethods = (typeof agentsContract)['methods'];
type AgentMethod = keyof AgentMethods;

/** 一次对后台的调用。 */
interface RecordedCall {
  readonly method: string;
  readonly input: unknown;
}

/** 撤回排队的消息时后台交回的那一条。 */
export const QUEUED = {
  id: 'q-1',
  enqueuedAt: '2026-12-05T12:00:00Z',
  text: '排着的那条',
  held: false,
  state: 'queued' as const,
};

function notUsed(name: string): never {
  throw new Error(`对话卡的单测用不到 ${name}`);
}

/** 假的 `ctx.agents`：记下每次调用；没排结果的方法回空对象，排了错误的就抛。 */
export function createFakeAgents(results: {
  readonly listProviders?: RpcOutput<AgentMethods['listProviders']>;
  readonly failures?: Partial<Record<AgentMethod, Error>>;
}) {
  const calls: RecordedCall[] = [];
  const proxy: ServiceProxy<typeof agentsContract> = {
    call: async (method, input) => {
      calls.push({ method, input });
      const failure = results.failures?.[method];
      if (failure !== undefined) {
        throw failure;
      }
      const outputs: { readonly [Name in AgentMethod]?: RpcOutput<AgentMethods[Name]> } = {
        listProviders: results.listProviders ?? { providers: [] },
        respond: {},
        cancel: {},
        archive: { archivedAt: '2026-12-05T12:00:00Z' },
        rename: {},
        unarchive: agentOf(),
        reload: agentOf(),
        applyConfig: agentOf(),
        clearAttention: {},
        withdrawQueued: { item: QUEUED },
        promoteQueued: {},
      };
      const output = outputs[method];
      return output ?? notUsed(method);
    },
    watch: () => notUsed('agents.watch'),
  };
  return { proxy, calls };
}

/** 假的 `ctx.workspaces`：订得上，但不推目录；位置下拉直接给输入区喂目录来测。 */
export function createFakeWorkspaces(): ServiceProxy<typeof workspacesContract> {
  return {
    call: () => notUsed('workspaces.call'),
    watch: (): TopicHandle => ({ cursor: () => undefined, close: () => undefined }),
  };
}

/** 假的 `ctx.hosts`：一台 host，状态由测试改。 */
export function createFakeHosts(initial: HostConnectionInfo) {
  let connection = initial;
  const listeners = new Set<() => void>();
  const retried: string[] = [];
  const hosts: HostConnections = {
    add: () => notUsed('hosts.add'),
    get: (hostId) => (hostId === connection.hostId ? connection : undefined),
    byAddress: () => notUsed('hosts.byAddress'),
    local: () => connection,
    whenOnline: () => notUsed('hosts.whenOnline'),
    list: () => [connection],
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    retryNow: (address) => retried.push(address),
    proxy: () => notUsed('hosts.proxy'),
  };
  const set = (patch: Partial<HostConnectionInfo>) => {
    connection = { ...connection, ...patch };
    listeners.forEach((listener) => listener());
  };
  return { hosts, set, retried };
}

/** 一台在线、对话服务可用的 host。 */
export function onlineConnection(): HostConnectionInfo {
  return {
    address: 'ws://host-1.test/ws',
    hostId: TEST_HOST,
    state: 'online',
    isLocal: true,
    nextRetryAt: null,
    hostEpoch: 'e1',
    hostVersion: '0.0.0',
    services: { agents: { available: true } },
    rejection: null,
  };
}

/**
 * 照真的发送：先把文字从草稿里拿走；排了错误的就把文字放回去再抛。拿走和放回在同一刻，
 * 是故意的：界面得在看不到中间那个空串时也把字找回来。
 */
function sendLikeTheService(
  conversation: Conversation,
  push: (patch: Partial<Conversation>) => void,
  failure: Error | null,
): void {
  const { draft } = conversation;
  push({ draft: { ...draft, text: '' } });
  if (failure !== null) {
    push({ draft });
    throw failure;
  }
}

/** 一份不会变的对话列表。 */
function staticList(agents: readonly Agent[]): AgentListLease {
  return {
    current: () => ({ isLoaded: true, agents }),
    subscribe: () => () => undefined,
    release: () => undefined,
  };
}

/**
 * 假的 `ctx.conversations`：一个对话，样子由测试推；记下草稿、暂存切换、发送、往上翻和引用。
 * `send` 照真的先拿走草稿里的文字，默认按阶段回结果；排了错误的就把文字放回去再抛。
 */
export function createFakeConversations(initial: Conversation, agents: readonly Agent[] = []) {
  let conversation = initial;
  const listeners = new Set<() => void>();
  const leases: { isFull: boolean; isReleased: boolean }[] = [];
  const drafts: Partial<ConversationDraft>[] = [];
  const switches: (ProviderChoice | null)[] = [];
  const sends: string[] = [];
  let sendFailure: Error | null = null;
  let olderLoads = 0;
  const push = (patch: Partial<Conversation>) => {
    conversation = { ...conversation, ...patch };
    listeners.forEach((listener) => listener());
  };
  const lease = (key: ConversationKey, isFull: boolean): ConversationLease => {
    const record = { isFull, isReleased: false };
    leases.push(record);
    return { key, release: () => (record.isReleased = true) };
  };
  const list = staticList(agents);
  const service: SharedConversations = {
    createDraft: () => notUsed('conversations.createDraft'),
    acquire: (key, options) => lease(key, options.isFull),
    get: () => conversation,
    subscribe: (_key, listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    setDraft: (_key, patch) => {
      drafts.push(patch);
      push({ draft: { ...conversation.draft, ...patch } });
    },
    stageSwitch: (_key, choice) => {
      switches.push(choice);
      push({ stagedSwitch: choice });
    },
    send: async (_key, options): Promise<SendResult> => {
      sends.push(options.activeTurnBehavior);
      sendLikeTheService(conversation, push, sendFailure);
      return conversation.phase === 'draft' ? 'created' : 'sent';
    },
    loadOlder: async () => {
      olderLoads += 1;
    },
    stopBackgroundWork: () => notUsed('conversations.stopBackgroundWork'),
    list: () => list,
  };
  return {
    service,
    push,
    leases,
    drafts,
    switches,
    sends,
    failSendWith: (error: Error) => {
      sendFailure = error;
    },
    olderLoads: () => olderLoads,
  };
}
