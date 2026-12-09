import {
  agentIdSchema,
  attachmentRoleOf,
  RemoteError,
  WORKSPACE_SEARCH_DEFAULT,
  type ActiveTurnBehavior,
  type Agent,
  type AgentCommand,
  type AttachmentSource,
  type ChatHistoryAttachment,
  type Cursor,
  type PermissionResponse,
  type ProviderInfo,
  type QueuedMessage,
  type RewindMode,
  type TimelinePage,
  type UploadedFileAttachment,
  type Workspace,
  type WorkspaceFile,
} from '@openatelier/sdk';
import type {
  EngineConfigInput,
  EngineCreateInput,
  EngineMessage,
  EnginePort,
  EngineProviderChoice,
} from '../client/engine-port.ts';
import type { EngineWatch } from '../client/engine-watchers.ts';
import { toChatHistory, toUploadedFile } from '../translate/attachments.ts';
import { toChatItem } from '../translate/chat-item.ts';
import {
  engineItemSchema,
  type EngineAgent,
  type EngineCommand,
  type EngineForkContext,
  type EngineQueueMiss,
  type EngineTimelinePage,
  type EngineWorkspace,
} from '../translate/engine-shapes.ts';
import {
  rewindSupportOf,
  toAgent,
  toAgentCommand,
  toProviderInfo,
  toQueuedMessage,
  toWorkspace,
  toWorkspaceFile,
} from '../translate/records.ts';
import { readAttachmentSource, readStoredFile } from './attachment-files.ts';
import { BackgroundWorkBoard } from './background-work-board.ts';
import { DraftCommandsCache } from './draft-commands.ts';
import { FeedPool } from './feed-pool.ts';
import { Mirror } from './mirror.ts';
import { PrivateDirectories } from './private-directories.ts';
import { QueueFeed } from './queue-feed.ts';
import { SubagentBoard } from './subagent-board.ts';
import { agentTimelineSource, TimelineFeed, type TimelineFeedLog } from './timeline-feed.ts';
import { canMarkUnread, type UnreadMarks } from './unread-marks.ts';

/** 哪个对话的哪个子 agent。 */
export interface SubagentRef {
  readonly agentId: string;
  readonly subagentId: string;
}

/** 拉条目流的哪一段：最后一页、往上翻或追赶。 */
export interface TimelineRange {
  readonly direction: 'tail' | 'before' | 'after';
  readonly cursor?: Cursor | undefined;
  readonly limit?: number | undefined;
}

/** 会话的选项。 */
export interface EngineSessionOptions {
  readonly log: TimelineFeedLog;
  /** 私有目录的根（`$OPENATELIER_HOME/private`），不用先建好。 */
  readonly privateRoot: string;
  /** 引擎存上传文件的目录：看图时只认这里面的。还没交过文件时可以不存在。 */
  readonly uploadsRoot: string;
  /**
   * 自己配的模型提供方扩展了哪个 CLI（引擎的快照里不说）；不是自己配的回 `undefined`，那就是它自己。
   * 不给就当没有自己配的。
   */
  readonly cliOf?: (providerId: string) => string | undefined;
  /** 用户标回未读的对话（需求 0159）：跨引擎重启一直是同一份，所以由会话外面传进来。 */
  readonly unreadMarks: UnreadMarks;
}

/** 新建对话的参数：不给目录时建在这个对话的私有目录里。 */
export type CreateAgentInput = Omit<EngineCreateInput, 'cwd' | 'workspaceId'> & {
  readonly workspaceId?: string | undefined;
};

/** 还没有对话时列命令的参数：不给目录时在私有目录的根里列。 */
type DraftCommandsInput = EngineProviderChoice & { readonly workspaceId?: string | undefined };

function notFound(what: string, id: string): RemoteError {
  return new RemoteError({ code: 'NOT_FOUND', message: `没有这个${what}：${id}` });
}

function conflict(message: string): RemoteError {
  return new RemoteError({ code: 'CONFLICT', message });
}

function isArchived(agent: EngineAgent): boolean {
  return (agent.archivedAt ?? null) !== null;
}

function queueMiss(reason: EngineQueueMiss, messageId: string): RemoteError {
  if (reason === 'not_found') {
    return notFound('排队的消息', messageId);
  }
  return conflict(`这条排队的消息已经在发了：${messageId}`);
}

/**
 * 跟一个连着的引擎之间的一次会话：对话和工作区的镜像、各对话共用的条目流和排队、每个方法翻成引擎的调用。
 * 引擎重启时整个会话扔掉重建，所以跟引擎连接有关的状态都只在这里。
 */
export class EngineSession {
  readonly agents = new Mirror<Agent>((agent) => agent.id);
  readonly workspaces = new Mirror<Workspace>((workspace) => workspace.id);
  readonly timelines: FeedPool<string, TimelineFeed>;
  readonly queues: FeedPool<string, QueueFeed>;
  readonly backgroundWork: BackgroundWorkBoard;
  readonly subagents: SubagentBoard;
  /** 正在被看的子 agent 的过程，每个一份。 */
  readonly subagentTimelines: FeedPool<SubagentRef, TimelineFeed>;
  private readonly port: EnginePort;
  private readonly options: EngineSessionOptions;
  private readonly privateDirectories: PrivateDirectories;
  private readonly watches: EngineWatch[] = [];
  private readonly draftCommands = new DraftCommandsCache();

  private constructor(
    port: EnginePort,
    options: EngineSessionOptions,
    privateDirectories: PrivateDirectories,
  ) {
    this.port = port;
    this.options = options;
    this.privateDirectories = privateDirectories;
    this.timelines = new FeedPool({
      open: (agentId) => TimelineFeed.open(agentTimelineSource(port, agentId), options.log),
      keyOf: (agentId) => agentId,
    });
    this.queues = new FeedPool({
      open: (agentId) => QueueFeed.open(port, agentId),
      keyOf: (agentId) => agentId,
    });
    this.subagents = new SubagentBoard(port);
    this.subagentTimelines = new FeedPool({
      open: ({ agentId, subagentId }) => {
        const source = this.subagents.timelineSource({ parentAgentId: agentId, subagentId });
        return TimelineFeed.open(source, options.log);
      },
      keyOf: ({ agentId, subagentId }) => `${agentId}\n${subagentId}`,
    });
    this.backgroundWork = new BackgroundWorkBoard(port, {
      log: options.log,
      hasInventory: (agentId) => {
        const summary = this.agents.get(agentId)?.backgroundWork;
        return summary !== undefined && summary !== null;
      },
    });
  }

  /**
   * 开一次会话：建好私有目录的根，订好对话和工作区的列表、后台任务和子 agent 的推送，等两边的第一份整份到了再返回。
   */
  static async start(port: EnginePort, options: EngineSessionOptions): Promise<EngineSession> {
    const privateDirectories = await PrivateDirectories.prepare(options.privateRoot);
    const session = new EngineSession(port, options, privateDirectories);
    session.watches.push(
      session.watchAgentList(),
      session.watchWorkspaceList(),
      session.backgroundWork.watch(),
      session.subagents.watch(),
    );
    await Promise.all(session.watches.map((watch) => watch.ready));
    return session;
  }

  /** 关掉这次会话的全部订阅。 */
  async close(): Promise<void> {
    await Promise.all([
      this.timelines.closeAll(),
      this.queues.closeAll(),
      this.subagentTimelines.closeAll(),
    ]);
    await Promise.all(this.watches.map((watch) => watch.release()));
  }

  /** 按路径打开目录。 */
  async openWorkspace(path: string): Promise<Workspace> {
    const workspace = this.translateWorkspace(await this.port.openWorkspace(path));
    this.workspaces.upsert(workspace);
    return workspace;
  }

  /** 取一个对话；没有回 `NOT_FOUND`。 */
  async getAgent(agentId: string): Promise<Agent> {
    return this.translateAgent(await this.readAgent(agentId));
  }

  /**
   * 新建对话并发第一条消息；同一个 agentId 重放得到同一个对话。不给目录时先建这个对话的私有目录、开成目录：
   * 建目录是幂等的，同一个路径引擎只开一个目录，所以重放也只有一个私有目录。
   */
  async createAgent(input: CreateAgentInput): Promise<Agent> {
    const workspace = await this.workspaceForNewAgent(input);
    const created = toAgent(
      await this.port.createAgent({ ...input, workspaceId: workspace.id, cwd: workspace.path }),
    );
    if (created === undefined) {
      throw new RemoteError({ code: 'INTERNAL', message: '新建的对话没有归属的目录' });
    }
    return created;
  }

  /** 发消息；运行中按 `activeTurnBehavior` 处理。 */
  async send(agentId: string, message: EngineMessage, activeTurnBehavior: ActiveTurnBehavior) {
    await this.readAgent(agentId);
    const { queuedMessageId } = await this.port.sendMessage(agentId, message, activeTurnBehavior);
    if (queuedMessageId === undefined) {
      return { deliveryStatus: 'sent' as const };
    }
    return { deliveryStatus: 'queued' as const, queuedMessageId };
  }

  /** 换提供方并发出这条消息。运行中只能排到这一轮之后，这条规则由引擎自己执行。 */
  async switchProvider(
    agentId: string,
    input: EngineProviderChoice & {
      readonly message: EngineMessage;
      readonly shouldQueue: boolean;
    },
  ) {
    await this.readAgent(agentId);
    const result = await this.port.switchProvider(agentId, input);
    if (result.queuedMessageId !== undefined) {
      return { deliveryStatus: 'queued' as const, queuedMessageId: result.queuedMessageId };
    }
    const agent = this.translateAgent(result.agent ?? (await this.readAgent(agentId)));
    return { deliveryStatus: 'switched' as const, agent };
  }

  /** 停掉这一回合。 */
  async cancel(agentId: string): Promise<void> {
    await this.readAgent(agentId);
    await this.port.cancel(agentId);
  }

  /**
   * 回答待处理请求：照引擎，直接转发。引擎的回答是单向消息、没有回执；请求处理掉以后，对话的待处理请求跟着更新，
   * 所有客户端的提示一起消失。两处几乎同时回答时，后到的那次被引擎忽略。
   */
  async respond(agentId: string, requestId: string, response: PermissionResponse): Promise<void> {
    await this.readAgent(agentId);
    await this.port.respondToPermission(agentId, requestId, response);
  }

  /** 归档。 */
  async archive(agentId: string): Promise<string> {
    await this.readAgent(agentId);
    return this.port.archive(agentId);
  }

  /** 改标题。引擎对运行中、已存起来、归档的对话都能改。 */
  async rename(agentId: string, title: string): Promise<void> {
    await this.readAgent(agentId);
    await this.port.rename(agentId, title);
  }

  /**
   * 恢复归档，回恢复后的对话。引擎恢复归档和重开是同一个请求，打到没归档、正在跑的对话上会打断它，
   * 所以没归档时原样返回当前的对话、不发请求（引擎的界面也只在归档的对话上给「恢复」）。
   */
  async unarchive(agentId: string): Promise<Agent> {
    const agent = await this.readAgent(agentId);
    if (!isArchived(agent)) {
      return this.translateAgent(agent);
    }
    return this.refresh(agentId);
  }

  /** 从引擎存的记录重开，回重开后的对话：正在跑的回合被打断，归档的一起恢复归档。 */
  async reload(agentId: string): Promise<Agent> {
    await this.readAgent(agentId);
    return this.refresh(agentId);
  }

  /**
   * 整组改模型、模式、思考强度，回改完的对话。中途被拒照引擎停在那一步、不回滚，前面改了的已经经对话列表推出去了。
   * 引擎被拒时只给一段错误文字、不给原因码，所以不读它，重新取一次对话按状态分错误码，错误文字只进日志。
   */
  async applyConfig(agentId: string, input: EngineConfigInput): Promise<Agent> {
    await this.readAgent(agentId);
    try {
      await this.port.applyConfig(agentId, input);
    } catch (error) {
      this.options.log('引擎没接受这次改设置', { agentId, error: String(error) });
      throw await this.explainConfigRejection(agentId, input.expectedProvider);
    }
    return this.getAgent(agentId);
  }

  /**
   * 清掉未读标记；已归档的对话引擎不动它。标回未读的那一层也去掉：引擎那边本来没有未读时它不会推新的快照，
   * 所以清完再取一次推出去。
   */
  async clearAttention(agentId: string): Promise<void> {
    await this.readAgent(agentId);
    await this.options.unreadMarks.remove(agentId);
    await this.port.clearAttention(agentId);
    this.agents.upsert(await this.getAgent(agentId));
  }

  /**
   * 把看过的对话标回未读（需求 0159），所有客户端一起出蓝点；看完（`clearAttention`）、再跑起来、归档时去掉。
   * 能不能标照内部引擎，见 {@link canMarkUnread}；不能时回 `CONFLICT`。
   */
  async markUnread(agentId: string): Promise<void> {
    const agent = await this.getAgent(agentId);
    if (!canMarkUnread(agent)) {
      throw conflict('这个对话现在不能标为未读：在跑、要你处理、已经没看过或者已归档');
    }
    await this.options.unreadMarks.add(agentId, new Date().toISOString());
    // 写记录的时候对话可能已经变了（别的客户端发了消息、跑起来了），再取一次推出去，不拿开头那份盖掉
    this.agents.upsert(await this.getAgent(agentId));
  }

  /** 撤回一条排队的消息，回撤回的那一条。 */
  async withdrawQueued(agentId: string, messageId: string): Promise<QueuedMessage> {
    await this.readAgent(agentId);
    const result = await this.port.withdrawQueued(agentId, messageId);
    if (!result.withdrawn) {
      throw queueMiss(result.reason, messageId);
    }
    return toQueuedMessage(result.item);
  }

  /** 现在就发出这一条和排在它前面的。 */
  async promoteQueued(
    agentId: string,
    messageId: string,
    activeTurnBehavior: Exclude<ActiveTurnBehavior, 'queue'>,
  ): Promise<void> {
    await this.readAgent(agentId);
    const miss = await this.port.promoteQueued(agentId, messageId, activeTurnBehavior);
    if (miss !== undefined) {
      throw queueMiss(miss, messageId);
    }
  }

  /**
   * 分叉要带的那段历史，来源是这个对话。引擎取不到时只给一段错误文字，不读它，只进日志。
   * @throws `RemoteError`：对话不存在（`NOT_FOUND`），引擎取不到（`CONFLICT`，`details.reason` 为 `rejected`）
   */
  async forkContext(agentId: string, boundary: Cursor | undefined): Promise<ChatHistoryAttachment> {
    await this.readAgent(agentId);
    const rejected = new RemoteError({
      code: 'CONFLICT',
      message: `取不到这个对话的历史：${agentId}`,
      details: { reason: 'rejected' },
    });
    let context: EngineForkContext;
    try {
      context = await this.port.forkContext(agentId, boundary);
    } catch (error) {
      this.options.log('引擎没取到分叉要带的历史', { agentId, error: String(error) });
      throw rejected;
    }
    const attachment = toChatHistory(context, agentIdSchema.parse(agentId));
    if (attachment === undefined) {
      this.options.log('引擎没给分叉要带的历史', { agentId });
      throw rejected;
    }
    return attachment;
  }

  /**
   * 把一个文件交给引擎存一份，回随消息带的附件（需求 0064）。引擎没存下时只给一段错误文字，不读它，只进日志。
   * @throws `RemoteError`：读不了这个文件（见 `readAttachmentSource`），引擎没存下（`CONFLICT`，`details.reason` 为
   * `rejected`）
   */
  async uploadAttachment(source: AttachmentSource): Promise<UploadedFileAttachment> {
    const file = await readAttachmentSource(source);
    try {
      const stored = await this.port.uploadFile(file);
      return toUploadedFile(stored, attachmentRoleOf(file.mimeType));
    } catch (error) {
      this.options.log('引擎没存下要随消息带的文件', {
        fileName: file.fileName,
        error: String(error),
      });
      throw new RemoteError({
        code: 'CONFLICT',
        message: `引擎没存下「${file.fileName}」`,
        details: { reason: 'rejected' },
      });
    }
  }

  /**
   * 读回引擎存下的一个文件（看图用）：只认引擎上传目录里的，见 `readStoredFile`。
   * @throws `RemoteError`：不在上传目录里（`INVALID_INPUT`，`details.reason` 为 `notUpload`）、不在了（`NOT_FOUND`）
   */
  readUpload(path: string): Promise<{ readonly data: string; readonly mimeType: string }> {
    return readStoredFile(path, this.options.uploadsRoot);
  }

  /**
   * 撤回到一条用户消息之前。正在跑的对话引擎自己先停掉这一轮再撤，这里不拦。不支持的那一种引擎也会拒，但对话
   * 快照上已经写着支持哪几种，在这里就挡掉、给一个能认的原因；引擎没撤成时只给一段错误文字，不读它，只进日志。
   * @throws `RemoteError`：对话不存在（`NOT_FOUND`），不支持这一种、引擎没撤成（`CONFLICT`，原因在 `details.reason`）
   */
  async rewind(
    agentId: string,
    target: { readonly messageId: string; readonly mode: RewindMode },
  ): Promise<void> {
    const agent = await this.readAgent(agentId);
    if (!rewindSupportOf(agent)[target.mode]) {
      throw new RemoteError({
        code: 'CONFLICT',
        message: `这个对话用的 CLI 不支持这种撤回：${target.mode}`,
        details: { reason: 'unsupported' },
      });
    }
    try {
      await this.port.rewind(agentId, target.messageId, target.mode);
    } catch (error) {
      this.options.log('引擎没撤成', { agentId, ...target, error: String(error) });
      throw new RemoteError({
        code: 'CONFLICT',
        message: `没撤成：${target.messageId}`,
        details: { reason: 'rejected' },
      });
    }
  }

  /** 停一件后台任务。 */
  async stopBackgroundWork(agentId: string, itemId: string): Promise<void> {
    await this.readAgent(agentId);
    await this.backgroundWork.stop(agentId, itemId);
  }

  /** 拉一页历史（按引擎的规则合好）。 */
  async fetchTimeline(agentId: string, input: TimelineRange): Promise<TimelinePage> {
    await this.readAgent(agentId);
    const page = await this.port.fetchTimeline(agentId, { ...input, projection: 'projected' });
    return this.translatePage(page);
  }

  /**
   * 这个对话里有这个子 agent 才往下走。
   * @throws `RemoteError`：对话不存在、没有这个子 agent（`NOT_FOUND`）
   */
  async requireSubagent(ref: SubagentRef): Promise<void> {
    await this.readAgent(ref.agentId);
    if (!(await this.subagents.has(ref.agentId, ref.subagentId))) {
      throw notFound('子 agent', ref.subagentId);
    }
  }

  /** 拉一页子 agent 自己的过程（引擎合好的页）。 */
  async fetchSubagentTimeline(ref: SubagentRef, input: TimelineRange): Promise<TimelinePage> {
    await this.requireSubagent(ref);
    const page = await this.port.fetchSubagentTimeline(ref.agentId, ref.subagentId, {
      ...input,
      projection: 'projected',
    });
    return this.translatePage(page);
  }

  private translatePage(page: EngineTimelinePage): TimelinePage {
    const items = page.entries.flatMap((entry) => {
      const item = engineItemSchema.safeParse(entry.item);
      if (!item.success) {
        return [];
      }
      const row = { ...entry, turnId: entry.turnId, item: item.data };
      return toChatItem(row, page.epoch, this.options.log) ?? [];
    });
    return {
      epoch: page.epoch,
      items,
      start: page.startCursor,
      end: page.endCursor,
      hasOlder: page.hasOlder,
      hasNewer: page.hasNewer,
      reset: page.reset,
    };
  }

  /** 能用的提供方：引擎配置里关掉的不列。 */
  async listProviders(): Promise<ProviderInfo[]> {
    const providers = await this.port.listProviders();
    return providers
      .filter((provider) => provider.enabled !== false)
      .map((provider) => toProviderInfo(provider, this.cliOf(provider.provider)));
  }

  private cliOf(providerId: string): string {
    return this.options.cliOf?.(providerId) ?? providerId;
  }

  /** 这个对话能用的命令。引擎不为归档的对话起 CLI，问了只会说没有这个对话，所以先挡掉。 */
  async listCommands(agentId: string): Promise<AgentCommand[]> {
    const agent = await this.readAgent(agentId);
    if (isArchived(agent)) {
      throw conflict(`对话已归档：${agentId}`);
    }
    return this.translateCommands(this.port.listCommands(agentId));
  }

  /**
   * 还没有对话时按选择列命令。没选目录的草稿发第一条时才建自己的私有目录，这里不替它建，在私有目录的根里列：
   * 那里没有目录自己的命令，列出来的就是全局的和 CLI 自己的。引擎每列一次要临时起一个 CLI，同样的选择、
   * 提供方也没变时直接回记下的（见 {@link DraftCommandsCache}）。
   */
  async listDraftCommands({ workspaceId, ...choice }: DraftCommandsInput): Promise<AgentCommand[]> {
    const cwd =
      workspaceId === undefined
        ? this.privateDirectories.root
        : this.requireWorkspace(workspaceId).path;
    const provider = (await this.listProviders()).find((each) => each.id === choice.provider);
    if (provider === undefined) {
      throw notFound('提供方', choice.provider);
    }
    if (provider.status !== 'ready') {
      throw new RemoteError({ code: 'UNAVAILABLE', message: `${provider.label} 现在不能用` });
    }
    const model = choice.model ?? provider.models.find((each) => each.isDefault)?.id;
    const request = { ...choice, model, cwd };
    // 提供方的样子也算进去：照引擎客户端，它的状态、模型、模式变了，记下的命令表就不作数
    const cacheKey = JSON.stringify([provider, request]);
    return this.draftCommands.get(cacheKey, () =>
      this.translateCommands(this.port.listDraftCommands(request)),
    );
  }

  /** 在一个目录里找文件和文件夹。 */
  async searchFiles(
    workspaceId: string,
    input: { readonly query: string; readonly limit?: number | undefined },
  ): Promise<WorkspaceFile[]> {
    const { path } = this.requireWorkspace(workspaceId);
    const limit = input.limit ?? WORKSPACE_SEARCH_DEFAULT;
    return (await this.port.searchFiles(path, input.query, limit)).map(toWorkspaceFile);
  }

  private translateAgent(agent: EngineAgent): Agent {
    const translated = toAgent(agent);
    if (translated === undefined) {
      throw notFound('对话', agent.id);
    }
    return this.options.unreadMarks.apply(translated);
  }

  // 引擎推来的对话翻成协议的、合上标回未读的那一层；没有目录的不要
  private translateAgents(agents: readonly EngineAgent[]): Agent[] {
    return agents.flatMap((agent) => {
      const translated = toAgent(agent);
      return translated === undefined ? [] : [this.options.unreadMarks.apply(translated)];
    });
  }

  private translateWorkspace(workspace: EngineWorkspace): Workspace {
    const isPrivate = this.privateDirectories.contains(workspace.workspaceDirectory);
    return toWorkspace(workspace, isPrivate ? 'private' : 'project');
  }

  private async workspaceForNewAgent(input: CreateAgentInput): Promise<Workspace> {
    if (input.workspaceId === undefined) {
      return this.openWorkspace(await this.privateDirectories.create(input.agentId));
    }
    return this.requireWorkspace(input.workspaceId);
  }

  private requireWorkspace(workspaceId: string): Workspace {
    const workspace = this.workspaces.get(workspaceId);
    if (workspace === undefined) {
      throw notFound('目录', workspaceId);
    }
    return workspace;
  }

  // 引擎没列成时只给一段错误文字（多半是 CLI 没起来），文字只进日志
  private async translateCommands(listing: Promise<EngineCommand[]>): Promise<AgentCommand[]> {
    const commands = await listing.catch((error: unknown) => {
      this.options.log('引擎没列出命令', { error: String(error) });
      throw new RemoteError({ code: 'UNAVAILABLE', message: '没能列出命令' });
    });
    return commands.map(toAgentCommand);
  }

  private async refresh(agentId: string): Promise<Agent> {
    await this.port.refresh(agentId);
    return this.getAgent(agentId);
  }

  // 改设置被拒以后按对话现在的状态分：没了、归档了、提供方变了，剩下的基本都是提供方不接受这个值
  private async explainConfigRejection(
    agentId: string,
    expectedProvider: string,
  ): Promise<RemoteError> {
    const agent = await this.readAgent(agentId);
    if (isArchived(agent)) {
      return conflict(`对话已归档：${agentId}`);
    }
    if (agent.provider !== expectedProvider) {
      return conflict(`对话的提供方已经变了：现在是 ${agent.provider}`);
    }
    return new RemoteError({ code: 'INVALID_INPUT', message: '提供方不接受这个设置' });
  }

  private async readAgent(agentId: string): Promise<EngineAgent> {
    const agent = await this.port.getAgent(agentId);
    if (agent === undefined) {
      throw notFound('对话', agentId);
    }
    return agent;
  }

  private watchAgentList(): EngineWatch {
    return this.port.watchAgents({
      snapshot: (agents, isComplete) => {
        this.agents.replaceAll(this.translateAgents(agents));
        // 只有拿到的就是全部时，才去掉不在里面的对话的标记；只是一页时缺的可能在下一页
        if (isComplete) {
          void this.options.unreadMarks.keepOnly(new Set(agents.map((agent) => agent.id)));
        }
      },
      upsert: (agent) =>
        this.translateAgents([agent]).forEach((translated) => this.agents.upsert(translated)),
      remove: (agentId) => {
        this.agents.remove(agentId);
        void this.options.unreadMarks.remove(agentId);
      },
    });
  }

  private watchWorkspaceList(): EngineWatch {
    return this.port.watchWorkspaces({
      snapshot: (workspaces) =>
        this.workspaces.replaceAll(
          workspaces.map((workspace) => this.translateWorkspace(workspace)),
        ),
      upsert: (workspace) => this.workspaces.upsert(this.translateWorkspace(workspace)),
      remove: (workspaceId) => this.workspaces.remove(workspaceId),
    });
  }
}
