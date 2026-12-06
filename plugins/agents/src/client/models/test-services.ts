import {
  agentIdSchema,
  type ConversationKey,
  type HostConnectionInfo,
  type HostConnections,
  type HostId,
  type NewDraftInput,
  type SharedConversations,
} from '@openatelier/sdk';

// 单测用的假服务：只做树卡模型用得到的那几样，别的方法调到就报错，免得测试悄悄依赖了没模拟的行为

function unused(name: string): () => never {
  return () => {
    throw new Error(`这个测试没有模拟 ${name}`);
  };
}

/** 测试里本机 host 的地址。 */
const LOCAL_ADDRESS = 'ws://local/ws';

/** 假的到各台 host 的连接：只有一台本机 host；`set` 改它此刻的样子并通知订阅者，`retried` 记下点过几次立即重试。 */
export function fakeLocalHost(hostId: HostId | null): {
  readonly service: HostConnections;
  readonly retried: string[];
  set(patch: Partial<HostConnectionInfo>): void;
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
  };
}

// 草稿的对话 id 按序号拼一个合格的 UUID，跟 test-agents 的对话用不同的段，不会撞
const DRAFT_ID_BASE = 900_000_000_000;

/** 假的共享对话数据：记下建了哪些草稿、哪些引用放了手。 */
export function fakeConversations(): {
  readonly service: SharedConversations;
  readonly drafts: NewDraftInput[];
  readonly releasedKeys: ConversationKey[];
} {
  const drafts: NewDraftInput[] = [];
  const releasedKeys: ConversationKey[] = [];
  const service: SharedConversations = {
    createDraft: (input) => {
      drafts.push(input);
      const agentId = agentIdSchema.parse(
        `00000000-0000-4000-8000-${String(DRAFT_ID_BASE + drafts.length)}`,
      );
      const key = { hostId: input.hostId, agentId };
      return { key, release: () => releasedKeys.push(key) };
    },
    acquire: unused('conversations.acquire'),
    get: unused('conversations.get'),
    subscribe: unused('conversations.subscribe'),
    setDraft: unused('conversations.setDraft'),
    stageSwitch: unused('conversations.stageSwitch'),
    send: unused('conversations.send'),
    loadOlder: unused('conversations.loadOlder'),
    list: unused('conversations.list'),
  };
  return { service, drafts, releasedKeys };
}
