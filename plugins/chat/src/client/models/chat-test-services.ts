import {
  type agentsContract,
  agentIdSchema,
  type fsContract,
  type workspacesContract,
  type AgentListLease,
  type Conversation,
  type ConversationDraft,
  type ConversationKey,
  attachmentRoleOf,
  type AttachmentSource,
  type ConversationLease,
  type Cursor,
  type HostConnectionInfo,
  type HostConnections,
  type NewDraftInput,
  type AgentCommand,
  type ProviderChoice,
  type RewindTarget,
  type RpcOutput,
  type SendResult,
  type SubagentTimeline,
  type SubagentTimelineLease,
  type UploadedFileAttachment,
  type ServiceProxy,
  type SharedConversations,
  type TopicHandle,
  type TopicSnapshot,
  type WorkspaceFile,
  type Agent,
  type Place,
  type Workspace,
} from '@openatelier/sdk';
import { agentOf, FORKED_AGENT_ID, TEST_HOME, TEST_HOST } from './chat-test-data.ts';

// agent对话框模型单测用的假服务：只做 agent对话框用到的那几样，记下调用，状态由测试推

type AgentMethods = (typeof agentsContract)['methods'];
type AgentMethod = keyof AgentMethods;
type FsMethods = (typeof fsContract)['methods'];
type FsMethod = keyof FsMethods;
type WorkspaceMethods = (typeof workspacesContract)['methods'];
type WorkspaceTopics = (typeof workspacesContract)['topics'];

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
  throw new Error(`agent对话框的单测用不到 ${name}`);
}

/** 假的命令表：一条管会话的，两条 skill。 */
const TEST_COMMANDS: AgentCommand[] = [
  { name: 'compact', description: '压缩上下文', argumentHint: null, kind: 'command' },
  { name: 'review', description: '审一遍改动', argumentHint: '[分支]', kind: 'skill' },
  { name: 'deploy', description: '发到测试环境', argumentHint: null, kind: 'skill' },
];

/** 假的目录里的文件，最匹配的在前。 */
const TEST_FILES: WorkspaceFile[] = [
  { path: 'src/app.ts', kind: 'file' },
  { path: 'src/app', kind: 'dir' },
  { path: 'README.md', kind: 'file' },
];

/** 假的 `ctx.agents`：记下每次调用；没排结果的方法回空对象，排了错误的就抛；停住了的方法等测试放行才回。 */
export function createFakeAgents(results: {
  readonly listProviders?: RpcOutput<AgentMethods['listProviders']>;
  /** 撤回排队项时回哪一条；不给就是那条没带附件的。 */
  readonly withdrawQueued?: RpcOutput<AgentMethods['withdrawQueued']>;
  readonly failures?: Partial<Record<AgentMethod, Error>>;
}) {
  const calls: RecordedCall[] = [];
  const held = new Map<AgentMethod, Promise<void>>();
  const proxy: ServiceProxy<typeof agentsContract> = {
    call: async (method, input) => {
      calls.push({ method, input });
      await held.get(method);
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
        withdrawQueued: results.withdrawQueued ?? { item: QUEUED },
        promoteQueued: {},
        readUpload: { data: TINY_PNG, mimeType: 'image/png' },
        listCommands: { commands: TEST_COMMANDS },
        listDraftCommands: { commands: TEST_COMMANDS },
      };
      const output = outputs[method];
      return output ?? notUsed(method);
    },
    watch: () => notUsed('agents.watch'),
  };
  /** 之后调这个方法都停住，调返回的函数才接着走。 */
  const hold = (method: AgentMethod) => {
    const { promise, resolve } = Promise.withResolvers<void>();
    held.set(method, promise);
    return () => {
      held.delete(method);
      resolve();
    };
  };
  return { proxy, calls, hold };
}

/** 假的 `ctx.workspaces`：一订上就推这几个目录；`open` 按路径回其中一个，没有就报错；找文件回固定的几个里对得上的。 */
export function createFakeWorkspaces(
  workspaces: readonly Workspace[] = [],
): ServiceProxy<typeof workspacesContract> {
  const snapshots: {
    readonly [Name in keyof WorkspaceTopics]: TopicSnapshot<WorkspaceTopics[Name]>;
  } = { list: { items: [...workspaces] } };
  return {
    call: async (method, input) => {
      if ('query' in input) {
        const items = TEST_FILES.filter((file) => file.path.includes(input.query));
        const found: {
          readonly [Name in keyof WorkspaceMethods]?: RpcOutput<WorkspaceMethods[Name]>;
        } = { searchFiles: { items } };
        return found[method] ?? notUsed(`workspaces.${method}`);
      }
      if (!('path' in input)) {
        return notUsed(`workspaces.${method}`);
      }
      const opened = workspaces.find((workspace) => workspace.path === input.path);
      if (opened === undefined) {
        throw new Error(`没有这个目录：${input.path}`);
      }
      const outputs: {
        readonly [Name in keyof WorkspaceMethods]?: RpcOutput<WorkspaceMethods[Name]>;
      } = { open: opened };
      return outputs[method] ?? notUsed(`workspaces.${method}`);
    },
    watch: (topic, _args, listener): TopicHandle => {
      const cursor = { epoch: 'e1', seq: 0 };
      listener.onOpening({
        mode: 'snapshot',
        reason: 'no-cursor',
        data: snapshots[topic],
        cursor,
      });
      return { cursor: () => cursor, close: () => undefined };
    },
  };
}

const HOME_PLACE: Place = { label: 'tester', path: TEST_HOME, kind: 'home' };

/** 假的 `ctx.fs`：只有主目录；`favorites` 是左栏的个人收藏，默认里面就是主目录（Mac 上照访达侧栏，可以没有它）。 */
export function createFakeFs(
  favorites: readonly Place[] = [HOME_PLACE],
): ServiceProxy<typeof fsContract> {
  return {
    call: async (method) => {
      const outputs: { readonly [Name in FsMethod]?: RpcOutput<FsMethods[Name]> } = {
        places: {
          favorites: [...favorites],
          locations: [],
          tags: [],
          known: { home: TEST_HOME, desktop: null, documents: null, downloads: null },
        },
      };
      return outputs[method] ?? notUsed(`fs.${method}`);
    },
    watch: () => notUsed('fs.watch'),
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
    plugins: null,
    pluginApi: null,
    safeMode: null,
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

/** 记下每一份引用要不要全文、放没放手。 */
function recordLeases() {
  const leases: { isFull: boolean; isReleased: boolean }[] = [];
  const lease = (key: ConversationKey, isFull: boolean): ConversationLease => {
    const record = { isFull, isReleased: false };
    leases.push(record);
    return { key, release: () => (record.isReleased = true) };
  };
  return { leases, lease };
}

const EMPTY_WINDOW: SubagentTimeline['window'] = {
  epoch: null,
  items: [],
  start: null,
  end: null,
  hasOlder: false,
  isLoadingOlder: false,
};
/** 还没推过内容时：界面写「正在取」。 */
const LOADING: SubagentTimeline = { window: EMPTY_WINDOW, sync: 'loading' };

/**
 * 假的子 agent 过程：测试用 `push` 摆它做了什么，用 `watched` 看有几处在看。开场是「正在取」，
 * 推过一次才算拿到。
 */
function fakeSubagentTimelines() {
  const timelines = new Map<string, SubagentTimeline>();
  const listeners = new Map<string, Set<() => void>>();
  const watched: string[] = [];
  const released: string[] = [];
  return {
    watched,
    released,
    /** 摆一个子 agent 做了什么；在看的那几处马上跟着变。 */
    push: (subagentId: string, timeline: Partial<SubagentTimeline>) => {
      const last = timelines.get(subagentId) ?? LOADING;
      timelines.set(subagentId, { ...last, sync: 'live', ...timeline });
      listeners.get(subagentId)?.forEach((listener) => listener());
    },
    lease: (subagentId: string): SubagentTimelineLease => {
      watched.push(subagentId);
      return {
        current: () => timelines.get(subagentId) ?? LOADING,
        subscribe: (listener) => {
          const forThis = listeners.get(subagentId) ?? new Set();
          listeners.set(subagentId, forThis);
          forThis.add(listener);
          return () => forThis.delete(listener);
        },
        loadOlder: async () => undefined,
        release: () => released.push(subagentId),
      };
    },
  };
}

/** 记下撤回和停后台任务；排了错误的，撤回照记，再抛。 */
function recordTurnTools() {
  const rewinds: RewindTarget[] = [];
  const stoppedWork: string[] = [];
  let rewindFailure: Error | null = null;
  const methods: Pick<SharedConversations, 'rewind' | 'stopBackgroundWork'> = {
    rewind: async (_key, target) => {
      rewinds.push(target);
      if (rewindFailure !== null) {
        throw rewindFailure;
      }
    },
    stopBackgroundWork: async (_key, itemId) => {
      stoppedWork.push(itemId);
    },
  };
  const failRewindWith = (error: Error) => {
    rewindFailure = error;
  };
  return { rewinds, stoppedWork, methods, failRewindWith };
}

/** 记下分叉：分到哪一条、放没放手；排了错误的照记再抛；停住了的等测试放行才回。 */
function recordForks() {
  const boundaries: (Cursor | null)[] = [];
  let releases = 0;
  let failure: Error | null = null;
  let held: Promise<void> | null = null;
  const fork = async (_key: ConversationKey, boundary: Cursor | undefined) => {
    boundaries.push(boundary ?? null);
    await held;
    if (failure !== null) {
      throw failure;
    }
    const key = { hostId: TEST_HOST, agentId: FORKED_AGENT_ID };
    return {
      key,
      release: () => {
        releases += 1;
      },
    };
  };
  return {
    boundaries,
    fork,
    releases: () => releases,
    failWith: (error: Error) => {
      failure = error;
    },
    /** 之后的分叉都停在取历史那一步，调返回的函数才接着走。 */
    hold: () => {
      const { promise, resolve } = Promise.withResolvers<void>();
      held = promise;
      return () => {
        held = null;
        resolve();
      };
    },
  };
}

/**
 * 假的 `ctx.conversations`：一个对话，样子由测试推；记下草稿、暂存切换、发送、往上翻、撤回、停后台任务和引用。
 * `send` 照真的先拿走草稿里的文字，默认按阶段回结果；排了错误的就把文字放回去再抛。
 */
/** 记下交上去的附件：按来源拼出引擎存下的那一份，追加进草稿。 */
function recordAttachments(read: () => Conversation, push: (patch: Partial<Conversation>) => void) {
  const sources: AttachmentSource[][] = [];
  let failure: Error | null = null;
  const attach = async (_key: ConversationKey, batch: readonly AttachmentSource[]) => {
    sources.push([...batch]);
    if (failure !== null) {
      throw failure;
    }
    const added = batch.map((source, index) => uploadedFileOf(source, sources.length, index));
    push({ draft: { ...read().draft, attachments: [...read().draft.attachments, ...added] } });
  };
  return {
    sources,
    attach,
    failWith: (error: Error) => {
      failure = error;
    },
  };
}

// 1×1 的透明 png：读图片的假结果
const TINY_PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

// 假的上传：每份都算这么大（1.5 KB）
const UPLOADED_SIZE = 1536;
const MIME_TYPES: Readonly<Record<string, string>> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  md: 'text/markdown',
  log: 'text/plain',
};
const OTHER_MIME_TYPE = 'application/octet-stream';

/** 按扩展名认类型：假服务够用就行。 */
function mimeTypeOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return MIME_TYPES[dot === -1 ? '' : name.slice(dot + 1).toLowerCase()] ?? OTHER_MIME_TYPE;
}

/** 假的「引擎存下的那一份」：名字取来源给的，路径按批次编号拼。 */
function uploadedFileOf(
  source: AttachmentSource,
  batch: number,
  index: number,
): UploadedFileAttachment {
  const name = source.kind === 'path' ? (source.path.split('/').at(-1) ?? '') : source.name;
  const mimeType = source.kind === 'path' ? mimeTypeOf(name) : source.mimeType;
  return {
    kind: 'uploadedFile',
    role: attachmentRoleOf(mimeType),
    id: `up-${batch}-${index}`,
    name,
    mimeType,
    size: UPLOADED_SIZE,
    path: `${TEST_HOME}/uploads/${name}`,
  };
}

/** 记下改草稿和暂存的换 CLI：两样都照真的写回对话里。 */
function recordDraftEdits(read: () => Conversation, push: (patch: Partial<Conversation>) => void) {
  const drafts: Partial<ConversationDraft>[] = [];
  const switches: (ProviderChoice | null)[] = [];
  const methods: Pick<SharedConversations, 'setDraft' | 'stageSwitch'> = {
    setDraft: (_key, patch) => {
      drafts.push(patch);
      push({ draft: { ...read().draft, ...patch } });
    },
    stageSwitch: (_key, choice) => {
      switches.push(choice);
      push({ stagedSwitch: choice });
    },
  };
  return { drafts, switches, methods };
}

/** 记下新开的每一份草稿：新开的草稿就是测试摆的那一个对话，假的共享数据里只有它。 */
/** 后面再接一位数字：一个测试里最多开 9 份草稿，再多 id 不合格式、解析就报错。 */
const LATER_DRAFT_ID_PREFIX = '00000000-0000-4000-8000-10000000000';

function recordCreatedDrafts(
  initial: Conversation,
  lease: (key: ConversationKey, isFull: boolean) => ConversationLease,
) {
  const createdDrafts: NewDraftInput[] = [];
  const createDraft: SharedConversations['createDraft'] = (input) => {
    // 第一份用测试里那个对话的 id（多数测试只开一份）；再开的每份给新 id，测得出两张卡是两份草稿
    const isFirstDraft = createdDrafts.length === 0;
    createdDrafts.push(input);
    const laterDraftId = `${LATER_DRAFT_ID_PREFIX}${createdDrafts.length}`;
    const agentId = isFirstDraft ? initial.agentId : agentIdSchema.parse(laterDraftId);
    return lease({ hostId: input.hostId, agentId }, false);
  };
  return { createdDrafts, createDraft };
}

export function createFakeConversations(initial: Conversation, agents: readonly Agent[] = []) {
  let conversation = initial;
  const listeners = new Set<() => void>();
  const { leases, lease } = recordLeases();
  const sends: string[] = [];
  let sendFailure: Error | null = null;
  let olderLoads = 0;
  const turnTools = recordTurnTools();
  const subagentWatch = fakeSubagentTimelines();
  const forks = recordForks();
  const push = (patch: Partial<Conversation>) => {
    conversation = { ...conversation, ...patch };
    listeners.forEach((listener) => listener());
  };
  const uploads = recordAttachments(() => conversation, push);
  const list = staticList(agents);
  const { drafts, switches, methods: draftEdits } = recordDraftEdits(() => conversation, push);
  const { createdDrafts, createDraft } = recordCreatedDrafts(initial, lease);
  const service: SharedConversations = {
    createDraft,
    fork: forks.fork,
    attach: uploads.attach,
    acquire: (key, options) => lease(key, options.isFull),
    get: () => conversation,
    subscribe: (_key, listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    ...draftEdits,
    send: async (_key, options): Promise<SendResult> => {
      sends.push(options.activeTurnBehavior);
      sendLikeTheService(conversation, push, sendFailure);
      return conversation.phase === 'draft' ? 'created' : 'sent';
    },
    loadOlder: async () => {
      olderLoads += 1;
    },
    ...turnTools.methods,
    watchSubagent: (_key, subagentId) => subagentWatch.lease(subagentId),
    list: () => list,
  };
  return {
    service,
    push,
    leases,
    drafts,
    createdDrafts,
    switches,
    sends,
    failSendWith: (error: Error) => {
      sendFailure = error;
    },
    olderLoads: () => olderLoads,
    turnTools,
    subagents: subagentWatch,
    forks,
    uploads,
  };
}
