import { randomUUID } from 'node:crypto';
import { mkdir, readdir, realpath, stat } from 'node:fs/promises';
import { basename, join, relative, sep } from 'node:path';
import {
  agentSchema,
  agentsContract,
  attachmentRoleOf,
  jsonValueSchema,
  RemoteError,
  WORKSPACE_SEARCH_DEFAULT,
  workspaceIdSchema,
  workspacesContract,
  type Agent,
  type AgentCommand,
  type AgentId,
  type BackgroundWorkItem,
  type BackgroundWorkState,
  type Context,
  type ProviderInfo,
  type ServiceContract,
  type ServiceImplementation,
  type ServiceStatus,
  type Subagent,
  type SubagentEvent,
  type TimelinePage,
  type Workspace,
  type WorkspaceFile,
  type WorkspaceId,
} from '@openatelier/sdk';
import { FAKE_PROVIDER_ID, fakeAgent } from './fake-agent.ts';
import {
  fakeAgentsControlContract,
  type AgentPatch,
  type FakeCall,
} from './fake-agents-control.ts';
import { FilteredTable } from './fake-agents-store.ts';

type AgentMethods = ServiceImplementation<typeof agentsContract>['methods'];
type AgentTopics = ServiceImplementation<typeof agentsContract>['topics'];
type WorkspacesImplementation = ServiceImplementation<typeof workspacesContract>;

const AGENTS = agentsContract.name;
const WORKSPACES = workspacesContract.name;
// 假 host 不出条目，条目流永远是这一个 epoch 的空流
const FAKE_EPOCH = 'fake-epoch';
const EMPTY_TIMELINE: TimelinePage = {
  epoch: FAKE_EPOCH,
  items: [],
  start: null,
  end: null,
  hasOlder: false,
  hasNewer: false,
  reset: false,
};
const FAKE_PROVIDER: ProviderInfo = {
  id: FAKE_PROVIDER_ID,
  label: 'Claude',
  cli: FAKE_PROVIDER_ID,
  source: 'official',
  description: null,
  status: 'ready',
  error: null,
  defaultModeId: null,
  modes: [],
  models: [],
};
const FAKE_COMMANDS: AgentCommand[] = [
  { name: 'compact', description: '压缩上下文', argumentHint: '[说明]', kind: 'command' },
  { name: 'fake-skill', description: '假的 skill', argumentHint: null, kind: 'skill' },
];
const MISSING_PATH_CODES: ReadonlySet<string> = new Set(['ENOENT', 'ENOTDIR']);
const PRIVATE_DIRECTORY_MODE = 0o700;

function nowText(): string {
  return new Date().toISOString();
}

function hasErrorCode(error: unknown, codes: ReadonlySet<string>): boolean {
  return error instanceof Error && 'code' in error && codes.has(String(error.code));
}

/** 假 host 的全部数据，三个服务共用这一份；只在内存里。私有目录照引擎插件建在磁盘上。 */
/** 按对话分的订阅方：谁订了哪个对话，变了就推给它们。 */
class AgentWatchers<Update> {
  private readonly watchers = new Map<AgentId, Set<(update: Update) => void>>();

  /** 订这个对话；返回退订的函数。 */
  watch(agentId: AgentId, push: (update: Update) => void): () => void {
    const watchers = this.watchers.get(agentId) ?? new Set();
    watchers.add(push);
    this.watchers.set(agentId, watchers);
    return () => watchers.delete(push);
  }

  notify(agentId: AgentId, update: Update): void {
    for (const push of this.watchers.get(agentId) ?? []) {
      push(update);
    }
  }
}

class FakeData {
  readonly agents = new FilteredTable<Agent>();
  readonly workspaces = new FilteredTable<Workspace>();
  readonly calls: FakeCall[] = [];
  private readonly backgroundWork = new Map<AgentId, readonly BackgroundWorkItem[]>();
  private readonly backgroundWorkWatchers = new AgentWatchers<BackgroundWorkState>();
  private readonly subagents = new Map<AgentId, readonly Subagent[]>();
  private readonly subagentWatchers = new AgentWatchers<SubagentEvent>();
  private workspaceCount = 0;
  private readonly privateRoot: string;
  private privateRealRoot: Promise<string> | undefined;

  constructor(privateRoot: string) {
    this.privateRoot = privateRoot;
  }

  record(service: string, method: string, input: object): void {
    // 入参里可能有 undefined 字段，先过一遍 JSON 再按 JSON 值存
    const json: unknown = JSON.parse(JSON.stringify(input));
    this.calls.push({ service, method, input: jsonValueSchema.parse(json) });
  }

  requireAgent(agentId: AgentId): Agent {
    const agent = this.agents.get(agentId);
    if (agent === undefined) {
      throw new RemoteError({ code: 'NOT_FOUND', message: `没有对话 ${agentId}` });
    }
    return agent;
  }

  requireWorkspace(workspaceId: WorkspaceId): Workspace {
    const workspace = this.workspaces.get(workspaceId);
    if (workspace === undefined) {
      throw new RemoteError({ code: 'NOT_FOUND', message: `没有目录 ${workspaceId}` });
    }
    return workspace;
  }

  updateAgent(agentId: AgentId, patch: AgentPatch): Agent {
    const agent = agentSchema.parse({
      ...this.requireAgent(agentId),
      ...patch,
      updatedAt: nowText(),
    });
    this.agents.put(agent);
    return agent;
  }

  /** 这个对话现在的后台任务。 */
  backgroundWorkOf(agentId: AgentId): BackgroundWorkState {
    return { items: [...(this.backgroundWork.get(agentId) ?? [])] };
  }

  /** 换掉这个对话的后台任务：推给订了它的，对话上的个数跟着变（照内部引擎，清空以后是 0 个，不是 `null`）。 */
  setBackgroundWork(agentId: AgentId, items: readonly BackgroundWorkItem[]): void {
    this.requireAgent(agentId);
    this.backgroundWork.set(agentId, items);
    this.updateAgent(agentId, {
      backgroundWork: { count: items.length, runningCount: items.length },
    });
    this.backgroundWorkWatchers.notify(agentId, this.backgroundWorkOf(agentId));
  }

  /** 订这个对话的后台任务；返回退订的函数。 */
  watchBackgroundWork(agentId: AgentId, push: (state: BackgroundWorkState) => void): () => void {
    return this.backgroundWorkWatchers.watch(agentId, push);
  }

  /** 这个对话现在的子 agent。 */
  subagentsOf(agentId: AgentId): readonly Subagent[] {
    return this.subagents.get(agentId) ?? [];
  }

  /** 这个对话里有这个子 agent 才往下走；没有回 `NOT_FOUND`。 */
  requireSubagent(agentId: AgentId, subagentId: string): void {
    this.requireAgent(agentId);
    if (!this.subagentsOf(agentId).some((subagent) => subagent.id === subagentId)) {
      throw new RemoteError({ code: 'NOT_FOUND', message: `没有子 agent ${subagentId}` });
    }
  }

  /** 换掉这个对话的子 agent：这一份里的都推 `upsert`，原来有、现在没有的推 `remove`。 */
  setSubagents(agentId: AgentId, items: readonly Subagent[]): void {
    this.requireAgent(agentId);
    const kept = new Set(items.map((subagent) => subagent.id));
    const gone = this.subagentsOf(agentId).filter((subagent) => !kept.has(subagent.id));
    this.subagents.set(agentId, items);
    for (const subagent of items) {
      this.subagentWatchers.notify(agentId, { kind: 'upsert', subagent });
    }
    for (const subagent of gone) {
      this.subagentWatchers.notify(agentId, { kind: 'remove', subagentId: subagent.id });
    }
  }

  /** 订这个对话的子 agent；返回退订的函数。 */
  watchSubagents(agentId: AgentId, push: (event: SubagentEvent) => void): () => void {
    return this.subagentWatchers.watch(agentId, push);
  }

  /** 照真 host：解析符号链接后同一个路径只有一个目录；不存在或不是目录回 `NOT_FOUND`。 */
  async openWorkspace(path: string): Promise<Workspace> {
    const resolvedPath = await realpath(path).catch((error: unknown) => {
      if (hasErrorCode(error, MISSING_PATH_CODES)) {
        throw new RemoteError({ code: 'NOT_FOUND', message: `目录不存在：${path}` });
      }
      throw error;
    });
    if (!(await stat(resolvedPath)).isDirectory()) {
      throw new RemoteError({ code: 'NOT_FOUND', message: `不是目录：${path}` });
    }
    const [existing] = this.workspaces.filter((workspace) => workspace.path === resolvedPath);
    if (existing !== undefined) {
      return existing;
    }
    this.workspaceCount += 1;
    const id = workspaceIdSchema.parse(`fake-workspace-${this.workspaceCount}`);
    const isPrivate = resolvedPath.startsWith(`${await this.preparePrivateRoot()}${sep}`);
    const workspace: Workspace = {
      id,
      path: resolvedPath,
      name: basename(resolvedPath),
      kind: isPrivate ? 'private' : 'project',
    };
    this.workspaces.put(workspace);
    return workspace;
  }

  /** 照引擎插件：给不带目录新建的对话建它的私有目录（0700，以对话 id 命名），开成目录。 */
  async openPrivateWorkspace(agentId: AgentId): Promise<Workspace> {
    const path = join(await this.preparePrivateRoot(), agentId);
    await mkdir(path, { recursive: true, mode: PRIVATE_DIRECTORY_MODE });
    return this.openWorkspace(path);
  }

  // 私有目录的根第一次用时建好、取真实路径：目录按真实路径比，路径在它下面就是私有目录
  private preparePrivateRoot(): Promise<string> {
    this.privateRealRoot ??= mkdir(this.privateRoot, {
      recursive: true,
      mode: PRIVATE_DIRECTORY_MODE,
    }).then(() => realpath(this.privateRoot));
    return this.privateRealRoot;
  }
}

/** 只读的：取对话、拉历史（总是空的）、列提供方。 */
function agentReadMethods(
  data: FakeData,
): Pick<AgentMethods, 'get' | 'fetchTimeline' | 'listProviders'> {
  return {
    get: async (input) => {
      data.record(AGENTS, 'get', input);
      return data.requireAgent(input.agentId);
    },
    fetchTimeline: async (input) => {
      data.record(AGENTS, 'fetchTimeline', input);
      data.requireAgent(input.agentId);
      return EMPTY_TIMELINE;
    },
    listProviders: async (input) => {
      data.record(AGENTS, 'listProviders', input);
      return { providers: [FAKE_PROVIDER] };
    },
  };
}

/** 列命令：总是那一份假命令，会回的错照引擎插件。 */
function agentCommandMethods(
  data: FakeData,
): Pick<AgentMethods, 'listCommands' | 'listDraftCommands'> {
  return {
    listCommands: async (input) => {
      data.record(AGENTS, 'listCommands', input);
      if (data.requireAgent(input.agentId).archivedAt !== null) {
        throw new RemoteError({ code: 'CONFLICT', message: `对话已归档 ${input.agentId}` });
      }
      return { commands: FAKE_COMMANDS };
    },
    listDraftCommands: async (input) => {
      data.record(AGENTS, 'listDraftCommands', input);
      if (input.workspaceId !== undefined) {
        data.requireWorkspace(input.workspaceId);
      }
      return { commands: FAKE_COMMANDS };
    },
  };
}

/** 发消息的：新建（连同第一条消息）、发消息、换提供方。假 host 不跑回合，只改对话的状态。 */
function agentMessageMethods(
  data: FakeData,
): Pick<AgentMethods, 'create' | 'send' | 'switchProvider'> {
  return {
    create: async (input) => {
      data.record(AGENTS, 'create', input);
      const existing = data.agents.get(input.agentId);
      if (existing !== undefined) {
        return existing;
      }
      const workspace =
        input.workspaceId === undefined
          ? await data.openPrivateWorkspace(input.agentId)
          : data.requireWorkspace(input.workspaceId);
      const agent = fakeAgent({
        id: input.agentId,
        workspaceId: workspace.id,
        cwd: workspace.path,
        provider: input.provider,
        model: input.model ?? null,
        thinkingOptionId: input.thinkingOptionId ?? null,
        currentModeId: input.modeId ?? null,
        status: 'running',
        lastUserMessageAt: nowText(),
      });
      data.agents.put(agent);
      return agent;
    },
    send: async (input) => {
      data.record(AGENTS, 'send', input);
      const isQueued =
        data.requireAgent(input.agentId).status === 'running' &&
        input.activeTurnBehavior === 'queue';
      if (isQueued) {
        return { deliveryStatus: 'queued', queuedMessageId: randomUUID() };
      }
      data.updateAgent(input.agentId, { status: 'running', lastUserMessageAt: nowText() });
      return { deliveryStatus: 'sent' };
    },
    switchProvider: async ({ agentId, provider, ...input }) => {
      data.record(AGENTS, 'switchProvider', { agentId, provider, ...input });
      const agent = data.updateAgent(agentId, { provider, status: 'running' });
      return { deliveryStatus: 'switched', agent };
    },
  };
}

/** 改对话状态的：停止、回答待处理请求、归档。 */
function agentStateMethods(data: FakeData): Pick<AgentMethods, 'cancel' | 'respond' | 'archive'> {
  return {
    cancel: async (input) => {
      data.record(AGENTS, 'cancel', input);
      if (data.requireAgent(input.agentId).status === 'running') {
        data.updateAgent(input.agentId, { status: 'idle' });
      }
      return {};
    },
    respond: async (input) => {
      data.record(AGENTS, 'respond', input);
      const { pendingPermissions } = data.requireAgent(input.agentId);
      data.updateAgent(input.agentId, {
        pendingPermissions: pendingPermissions.filter((request) => request.id !== input.requestId),
      });
      return {};
    },
    archive: async (input) => {
      data.record(AGENTS, 'archive', input);
      const archivedAt = nowText();
      const { status } = data.requireAgent(input.agentId);
      data.updateAgent(input.agentId, {
        archivedAt,
        status: status === 'running' ? 'idle' : status,
      });
      return { archivedAt };
    },
  };
}

/** 清未读、标回未读：照引擎插件的规则只改对话的未读标记（需求 0033、0159）。 */
function agentAttentionMethods(
  data: FakeData,
): Pick<AgentMethods, 'clearAttention' | 'markUnread'> {
  return {
    clearAttention: async (input) => {
      data.record(AGENTS, 'clearAttention', input);
      // 已归档的对话照引擎不动
      if (data.requireAgent(input.agentId).archivedAt === null) {
        data.updateAgent(input.agentId, {
          requiresAttention: false,
          attentionReason: null,
          attentionTimestamp: null,
        });
      }
      return {};
    },
    markUnread: async (input) => {
      data.record(AGENTS, 'markUnread', input);
      const agent = data.requireAgent(input.agentId);
      const isSettled = ['idle', 'closed', 'error'].includes(agent.status);
      const canMark =
        isSettled &&
        !agent.requiresAttention &&
        agent.pendingPermissions.length === 0 &&
        agent.archivedAt === null;
      if (!canMark) {
        throw new RemoteError({ code: 'CONFLICT', message: '这个对话现在不能标为未读' });
      }
      data.updateAgent(agent.id, {
        requiresAttention: true,
        attentionReason: agent.status === 'error' ? 'error' : 'finished',
        attentionTimestamp: new Date().toISOString(),
      });
      return {};
    },
  };
}

/** 改名、恢复归档、改设置、重开：照引擎插件的规则只改对话的状态（需求 0033）。 */
function agentSettingsMethods(
  data: FakeData,
): Pick<AgentMethods, 'rename' | 'unarchive' | 'applyConfig' | 'reload'> {
  return {
    rename: async (input) => {
      data.record(AGENTS, 'rename', input);
      data.updateAgent(input.agentId, { title: input.title });
      return {};
    },
    unarchive: async (input) => {
      data.record(AGENTS, 'unarchive', input);
      const agent = data.requireAgent(input.agentId);
      return agent.archivedAt === null ? agent : data.updateAgent(agent.id, { archivedAt: null });
    },
    applyConfig: async (input) => {
      data.record(AGENTS, 'applyConfig', input);
      const agent = data.requireAgent(input.agentId);
      const isStale = agent.archivedAt !== null || agent.provider !== input.expectedProvider;
      if (isStale) {
        throw new RemoteError({ code: 'CONFLICT', message: '对话已归档或者提供方已经变了' });
      }
      const patch: AgentPatch = {
        ...(input.model === undefined ? {} : { model: input.model }),
        ...(input.thinkingOptionId === undefined
          ? {}
          : { thinkingOptionId: input.thinkingOptionId }),
        ...(input.modeId === undefined ? {} : { currentModeId: input.modeId }),
      };
      return data.updateAgent(agent.id, patch);
    },
    reload: async (input) => {
      data.record(AGENTS, 'reload', input);
      const { status } = data.requireAgent(input.agentId);
      return data.updateAgent(input.agentId, {
        archivedAt: null,
        status: status === 'running' ? 'idle' : status,
      });
    },
  };
}

// 假 host 的排队总是空的，撤回、提前哪一条都找不到
function missingQueued(
  data: FakeData,
  method: string,
  input: { agentId: AgentId; messageId: string },
): never {
  data.record(AGENTS, method, input);
  data.requireAgent(input.agentId);
  throw new RemoteError({ code: 'NOT_FOUND', message: `没有排队的消息 ${input.messageId}` });
}

/** 排队的撤回、提前：排队总是空的，都回 `NOT_FOUND`。 */
function agentQueueMethods(data: FakeData): Pick<AgentMethods, 'withdrawQueued' | 'promoteQueued'> {
  return {
    withdrawQueued: async (input) => missingQueued(data, 'withdrawQueued', input),
    promoteQueued: async (input) => missingQueued(data, 'promoteQueued', input),
  };
}

/** 停后台任务照引擎插件：没有这一项回 `NOT_FOUND`，不能停回 `CONFLICT`，停了就从那份里去掉。 */
function agentBackgroundWorkMethods(data: FakeData): Pick<AgentMethods, 'stopBackgroundWork'> {
  return {
    stopBackgroundWork: async (input) => {
      data.record(AGENTS, 'stopBackgroundWork', input);
      data.requireAgent(input.agentId);
      const { items } = data.backgroundWorkOf(input.agentId);
      const item = items.find((each) => each.id === input.itemId);
      if (item === undefined) {
        throw new RemoteError({ code: 'NOT_FOUND', message: `没有这件后台任务 ${input.itemId}` });
      }
      if (!item.canStop) {
        throw new RemoteError({ code: 'CONFLICT', message: `这件后台任务不能停 ${input.itemId}` });
      }
      data.setBackgroundWork(
        input.agentId,
        items.filter((each) => each.id !== input.itemId),
      );
      return {};
    },
  };
}

/**
 * 撤回照引擎插件：这个对话不支持的那一种回 `CONFLICT`（`details.reason` 为 `unsupported`）。
 * 假 host 的条目流一直是空的，撤了也没有条目可少；测试看调用记录。
 */
function agentRewindMethods(data: FakeData): Pick<AgentMethods, 'rewind'> {
  return {
    rewind: async (input) => {
      data.record(AGENTS, 'rewind', input);
      const agent = data.requireAgent(input.agentId);
      if (!agent.rewind[input.mode]) {
        throw new RemoteError({
          code: 'CONFLICT',
          message: `这个对话不支持这种撤回 ${input.mode}`,
          details: { reason: 'unsupported' },
        });
      }
      return {};
    },
  };
}

/** 子 agent 是测试经控制服务摆的那一份；它们的过程一直是空的。没有这个子 agent 回 `NOT_FOUND`。 */
function subagentTopics(data: FakeData): Pick<AgentTopics, 'subagents' | 'subagentTimeline'> {
  return {
    subagents: async ({ agentId }, _request, sink) => {
      data.requireAgent(agentId);
      const dispose = data.watchSubagents(agentId, (event) => sink.push(event));
      const opening = {
        mode: 'snapshot' as const,
        data: { items: [...data.subagentsOf(agentId)] },
      };
      return { opening, dispose };
    },
    subagentTimeline: async ({ agentId, subagentId }) => {
      data.requireSubagent(agentId, subagentId);
      const opening = {
        mode: 'snapshot' as const,
        data: EMPTY_TIMELINE,
        position: { epoch: FAKE_EPOCH, seq: 0 },
      };
      return { opening, dispose: () => undefined };
    },
  };
}

// 假 host 的条目流一直是空的，分叉带的历史也是一段空的
const FAKE_CHAT_HISTORY = {
  kind: 'chatHistory' as const,
  title: 'Chat history',
  text: '<chat-history-summary>No chat history to display.</chat-history-summary>',
  itemCount: 0,
};

function subagentMethods(data: FakeData): Pick<AgentMethods, 'fetchSubagentTimeline'> {
  return {
    fetchSubagentTimeline: async (input) => {
      data.record(AGENTS, 'fetchSubagentTimeline', input);
      data.requireSubagent(input.agentId, input.subagentId);
      return EMPTY_TIMELINE;
    },
  };
}

// 假 host 不真的存文件，路径只是个名字
const FAKE_UPLOADS = '/fake-host/uploads';
// 假 host 不读文件、认不出类型：按路径交来的都当二进制文件；要测图片用 data
const UNKNOWN_TYPE = 'application/octet-stream';

/**
 * 照引擎回一份存下的文件：id 按先后编；当图片还是当文件照契约的规矩按类型定。看图只认交过的：
 * 按 data 交的回原样的 base64，按路径交的回空内容（假 host 不读文件），没交过的回 NOT_FOUND。
 */
function attachmentMethods(data: FakeData): Pick<AgentMethods, 'uploadAttachment' | 'readUpload'> {
  let uploadCount = 0;
  const stored = new Map<string, { readonly data: string; readonly mimeType: string }>();
  return {
    readUpload: async (input) => {
      data.record(AGENTS, 'readUpload', input);
      const file = stored.get(input.path);
      if (file === undefined) {
        throw new RemoteError({ code: 'NOT_FOUND', message: `${input.path} 不是交过的文件` });
      }
      return file;
    },
    uploadAttachment: async (input) => {
      data.record(AGENTS, 'uploadAttachment', input);
      const { source } = input;
      uploadCount += 1;
      const id = `upload_${String(uploadCount)}`;
      const file =
        source.kind === 'data'
          ? {
              name: source.name,
              mimeType: source.mimeType,
              size: Buffer.from(source.data, 'base64').byteLength,
            }
          : { name: basename(source.path), mimeType: UNKNOWN_TYPE, size: 0 };
      const role = attachmentRoleOf(file.mimeType);
      const path = `${FAKE_UPLOADS}/${id}/${file.name}`;
      stored.set(path, {
        data: source.kind === 'data' ? source.data : '',
        mimeType: file.mimeType,
      });
      return { attachment: { kind: 'uploadedFile', role, id, ...file, path } };
    },
  };
}

function forkMethods(data: FakeData): Pick<AgentMethods, 'forkContext'> {
  return {
    forkContext: async (input) => {
      data.record(AGENTS, 'forkContext', input);
      data.requireAgent(input.agentId);
      return { attachment: { ...FAKE_CHAT_HISTORY, sourceAgentId: input.agentId } };
    },
  };
}

/**
 * 列表照引擎插件：默认不列已归档的，归档了就从那份里 `remove`；条目流和排队总是空的；
 * 后台任务是测试经控制服务摆的那一份。
 */
function agentTopics(data: FakeData): AgentTopics {
  return {
    ...subagentTopics(data),
    list: async ({ filter }, _request, sink) => {
      const shouldIncludeArchived = filter?.includeArchived === true;
      const matches = (agent: Agent) => agent.archivedAt === null || shouldIncludeArchived;
      const dispose = data.agents.subscribe(matches, {
        upsert: (agent) => sink.push({ kind: 'upsert', agent }),
        remove: (agentId) => sink.push({ kind: 'remove', agentId }),
      });
      return {
        opening: { mode: 'snapshot', data: { items: data.agents.filter(matches) } },
        dispose,
      };
    },
    timeline: async ({ agentId }) => {
      data.requireAgent(agentId);
      const opening = {
        mode: 'snapshot' as const,
        data: EMPTY_TIMELINE,
        position: { epoch: FAKE_EPOCH, seq: 0 },
      };
      return { opening, dispose: () => undefined };
    },
    queue: async ({ agentId }) => {
      data.requireAgent(agentId);
      const opening = { mode: 'snapshot' as const, data: { held: false, items: [] } };
      return { opening, dispose: () => undefined };
    },
    backgroundWork: async ({ agentId }, _request, sink) => {
      data.requireAgent(agentId);
      const dispose = data.watchBackgroundWork(agentId, (state) => sink.push(state));
      const opening = { mode: 'snapshot' as const, data: data.backgroundWorkOf(agentId) };
      return { opening, dispose };
    },
  };
}

/** 在磁盘上的目录里按名字找：没写字给第一层，写了就往下每一层找名字里含这几个字的；不照 `.gitignore`。 */
async function searchDirectory(root: string, query: string): Promise<WorkspaceFile[]> {
  const entries = await readdir(root, { recursive: query !== '', withFileTypes: true });
  const wanted = query.toLowerCase();
  return entries
    .filter((entry) => entry.name.toLowerCase().includes(wanted))
    .map((entry): WorkspaceFile => ({
      path: relative(root, join(entry.parentPath, entry.name)),
      kind: entry.isDirectory() ? 'dir' : 'file',
    }))
    .toSorted((left, right) => left.path.localeCompare(right.path));
}

function workspacesImplementation(data: FakeData): WorkspacesImplementation {
  return {
    methods: {
      searchFiles: async (input) => {
        data.record(WORKSPACES, 'searchFiles', input);
        const { path } = data.requireWorkspace(input.workspaceId);
        const found = await searchDirectory(path, input.query);
        return { items: found.slice(0, input.limit ?? WORKSPACE_SEARCH_DEFAULT) };
      },
      open: async (input) => {
        data.record(WORKSPACES, 'open', input);
        return data.openWorkspace(input.path);
      },
    },
    topics: {
      list: async ({ ids }, _request, sink) => {
        const matches = (workspace: Workspace) => ids?.includes(workspace.id) ?? true;
        const dispose = data.workspaces.subscribe(matches, {
          upsert: (workspace) => sink.push({ kind: 'upsert', workspace }),
          remove: (workspaceId) => sink.push({ kind: 'remove', workspaceId }),
        });
        const items = data.workspaces.filter(matches);
        return { opening: { mode: 'snapshot', data: { items } }, dispose };
      },
    },
  };
}

/** 内核提供了一个服务以后的句柄（跟 host-core 的 `RemoteHub.provide` 回的同一个形状）。 */
interface KernelService {
  setStatus(status: ServiceStatus): void;
}

/** host 交给测试入口服务的内核服务表（跟 host-core 的 `RemoteHub` 同一个形状，testkit 不依赖 host-core）。 */
interface KernelServiceTable {
  provide<Contract extends ServiceContract>(
    contract: Contract,
    implementation: ServiceImplementation<Contract>,
  ): KernelService;
}

function provideControl(
  kernel: KernelServiceTable,
  data: FakeData,
  services: Readonly<Record<'agents' | 'workspaces', KernelService>>,
): void {
  kernel.provide(fakeAgentsControlContract, {
    methods: {
      putAgent: async ({ agent }) => {
        data.agents.put(agent);
        return {};
      },
      patchAgent: async ({ agentId, patch }) => data.updateAgent(agentId, patch),
      removeAgent: async ({ agentId }) => {
        data.agents.delete(agentId);
        return {};
      },
      setBackgroundWork: async ({ agentId, items }) => {
        data.setBackgroundWork(agentId, items);
        return {};
      },
      setSubagents: async ({ agentId, items }) => {
        data.setSubagents(agentId, items);
        return {};
      },
      setServiceStatus: async ({ service, status }) => {
        services[service].setStatus(status);
        return {};
      },
      calls: async () => ({ calls: [...data.calls] }),
      clearCalls: async () => {
        data.calls.length = 0;
        return {};
      },
    },
    topics: {},
  });
}

/**
 * 假 host 的服务：在内核的服务表上提供内存里的 `agents`、`workspaces`，以及测试用的 `fakeAgentsControl`。
 * 不带目录新建的对话照引擎插件放在 `ctx.paths.privateWorkspaces` 下。只有测试入口
 * （`apps/host/src/testing/fake-agents-host.ts`）把它直接挂在 host 上（不经插件），正式入口、开发入口不挂。
 */
export const fakeAgentsServices = {
  name: 'fake-agents',
  inject: ['paths'],
  apply(ctx: Context, kernel: KernelServiceTable): void {
    const data = new FakeData(ctx.paths.privateWorkspaces);
    const agents = kernel.provide(agentsContract, {
      methods: {
        ...agentReadMethods(data),
        ...agentCommandMethods(data),
        ...agentMessageMethods(data),
        ...agentStateMethods(data),
        ...agentSettingsMethods(data),
        ...agentAttentionMethods(data),
        ...agentQueueMethods(data),
        ...agentBackgroundWorkMethods(data),
        ...agentRewindMethods(data),
        ...subagentMethods(data),
        ...forkMethods(data),
        ...attachmentMethods(data),
      },
      topics: agentTopics(data),
    });
    const workspaces = kernel.provide(workspacesContract, workspacesImplementation(data));
    provideControl(kernel, data, { agents, workspaces });
  },
};
