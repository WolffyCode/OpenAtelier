import {
  agentIdSchema,
  agentsContract,
  RemoteError,
  type ActiveTurnBehavior,
  type Agent,
  type AgentId,
  type AttachmentSource,
  type Cursor,
  type HostId,
  type ProviderChoice,
  type UploadedFileAttachment,
} from '@openatelier/protocol';
import { Service, type Context } from 'cordis';
import type { HostsService } from '../hosts/hosts-service.ts';
import { AgentDirectory } from './agent-directory.ts';
import type {
  AgentListLease,
  AgentListOptions,
  Conversation,
  ConversationDraft,
  ConversationKey,
  ConversationLease,
  NewDraftInput,
  RewindTarget,
  SendResult,
  ServiceProxy,
  SharedConversations,
  SubagentTimelineLease,
} from '@openatelier/sdk';
import { ConversationRecord, type FullSubscriptions } from './conversation-record.ts';
import { ConversationSender } from './conversation-sender.ts';
import { applySubagentEvent } from './subagent-list.ts';
import { SubagentTimelines } from './subagent-timelines.ts';
import {
  applyItem,
  applyRetirement,
  EMPTY_WINDOW,
  mergePage,
  prependOlderPage,
  replaceWithPage,
} from './timeline-window.ts';

/** 建 {@link ConversationsService} 要的东西：到各台 host 的连接，和生成 UUID（新对话的 id、消息的 id）。 */
export interface ConversationsOptions {
  readonly hosts: HostsService;
  readonly randomUUID: () => string;
}

const EMPTY_DRAFT: ConversationDraft = {
  text: '',
  attachments: [],
  workspaceId: null,
  choice: null,
};

function recordKeyOf(key: ConversationKey): string {
  return JSON.stringify([key.hostId, key.agentId]);
}

/** 共享对话数据 `ctx.conversations` 的实现，接口见 sdk 的 `SharedConversations`。 */
export class ConversationsService extends Service implements SharedConversations {
  private readonly records = new Map<string, ConversationRecord>();
  // 不带已归档的列表：每个对话背后的那条，也给列表的使用者共用
  private readonly directories = new Map<HostId, AgentDirectory>();
  // 带已归档的列表：只有列表的使用者要（进已归档视图时）
  private readonly archivedDirectories = new Map<HostId, AgentDirectory>();
  private readonly hosts: HostsService;
  private readonly agents: ServiceProxy<typeof agentsContract>;
  private readonly sender: ConversationSender;
  private readonly subagentTimelines: SubagentTimelines;
  private readonly randomUUID: () => string;

  /** 连接断开、恢复时更新各对话的同步状态，连上后接着查结果不明的建对话。 */
  constructor(ctx: Context, options: ConversationsOptions) {
    super(ctx, 'conversations');
    this.hosts = options.hosts;
    this.randomUUID = options.randomUUID;
    this.agents = options.hosts.proxy(agentsContract);
    this.subagentTimelines = new SubagentTimelines({
      agents: this.agents,
      isOnline: (hostId) => this.hosts.get(hostId)?.state === 'online',
    });
    this.sender = new ConversationSender({
      agents: this.agents,
      randomUUID: options.randomUUID,
      isOnline: (hostId) => this.hosts.get(hostId)?.state === 'online',
      onCreated: (record) => this.syncSubscriptions(record),
    });
    ctx.effect(() => this.hosts.subscribe(() => this.hostsChanged()), 'ctx.conversations');
  }

  /**
   * 新建一份草稿：客户端先生成对话的 id（UUID），发第一条消息时连同它一起建出来。返回的引用由调用方放手；
   * 把 `key` 交给要显示它的地方，那边自己再 {@link acquire}。
   * @throws 注入的 `randomUUID` 给的不是 UUID 时
   */
  createDraft(input: NewDraftInput): ConversationLease {
    const agentId = agentIdSchema.parse(this.randomUUID());
    const record = this.addRecord({
      hostId: input.hostId,
      agentId,
      phase: 'draft',
      draft: {
        ...EMPTY_DRAFT,
        workspaceId: input.workspaceId ?? null,
        choice: input.choice ?? null,
        attachments: input.attachments ?? [],
      },
    });
    return this.lease(record, false);
  }

  /**
   * 用一个对话：拿到一份引用，用完放手。`isFull` 为真表示要全文（条目和排队），比如 agent对话框看得见时；
   * 只要标题、状态时给 `false`。客户端没见过的对话当作后台有的打开，查不到时变成 `missing`。
   */
  acquire(key: ConversationKey, options: { readonly isFull: boolean }): ConversationLease {
    const record =
      this.records.get(recordKeyOf(key)) ??
      this.addRecord({ ...key, phase: 'live', draft: EMPTY_DRAFT });
    return this.lease(record, options.isFull);
  }

  /** 一个对话现在的样子；没有使用者时返回 `undefined`。 */
  get(key: ConversationKey): Conversation | undefined {
    return this.records.get(recordKeyOf(key))?.current();
  }

  /**
   * 对话变了就调 `listener`；返回取消的函数。
   * @throws 这个对话没有使用者时（先 {@link acquire}）
   */
  subscribe(key: ConversationKey, listener: () => void): () => void {
    return this.requireRecord(key).subscribe(listener);
  }

  /**
   * 改草稿：文字、附件随时能改，几处的输入框共用这一份；目录和提供方选择只在草稿阶段能改。
   * @throws 这个对话没有使用者，或者不是草稿却要改目录、提供方时
   */
  setDraft(key: ConversationKey, patch: Partial<ConversationDraft>): void {
    const record = this.requireRecord(key);
    const { phase, draft } = record.current();
    const isChoosingTarget = patch.workspaceId !== undefined || patch.choice !== undefined;
    if (isChoosingTarget && phase !== 'draft') {
      throw new Error('目录和提供方只在草稿阶段能改；建出来的对话换提供方用 stageSwitch');
    }
    record.draftRevision += 1;
    record.update({ draft: { ...draft, ...patch } });
  }

  /**
   * 把文件交给这个对话所在的 host 存一份、加到草稿附件的最后，见 sdk 的 `SharedConversations.attach`。
   * @throws 这个对话没有使用者时
   */
  async attach(key: ConversationKey, sources: readonly AttachmentSource[]): Promise<void> {
    this.requireRecord(key);
    const uploaded: UploadedFileAttachment[] = [];
    // 一个个交：跟内部引擎的客户端一样，大文件不同时占着连接
    for (const source of sources) {
      const { attachment } = await this.agents.call('uploadAttachment', {
        hostId: key.hostId,
        source,
      });
      uploaded.push(attachment);
    }
    // 交的时候对话被放手了：草稿已经没了，不加
    const record = this.records.get(recordKeyOf(key));
    if (record === undefined) {
      return;
    }
    const { draft } = record.current();
    record.draftRevision += 1;
    record.update({ draft: { ...draft, attachments: [...draft.attachments, ...uploaded] } });
  }

  /**
   * 暂存换提供方：不马上换，下一条消息发出时一起提交。给 `null` 或者选回对话现在的提供方就是取消；
   * 对话在别处已经换到了这个提供方时自动作废。
   * @throws 这个对话没有使用者，或者还没建出来时（草稿直接改 `choice`）
   */
  stageSwitch(key: ConversationKey, choice: ProviderChoice | null): void {
    const record = this.requireRecord(key);
    const { phase, agent } = record.current();
    if (phase !== 'live') {
      throw new Error('只有建出来的对话能暂存换提供方；草稿直接改 choice');
    }
    const isCurrentProvider =
      choice !== null && agent !== null && choice.provider === agent.provider;
    record.update({ stagedSwitch: isCurrentProvider ? null : choice });
  }

  /**
   * 把草稿里的文字和附件发出去（有文字或者有附件才发）。草稿时建对话（失败回到草稿、文字还在；结果不明时连上后先查再决定）；
   * 有暂存的切换时换提供方；否则直接发，运行中怎么办由 `activeTurnBehavior` 明确给出。草稿没选目录时建对话不带目录，
   * host 给它建私有目录。
   * @throws（Promise 失败）{@link RemoteError}：没有内容、没选提供方（`INVALID_INPUT`），正在建（`CONFLICT`），
   * 以及调用本身的错误（`UNAVAILABLE`、`UNKNOWN_OUTCOME`、host 回的错误）
   */
  send(
    key: ConversationKey,
    options: { readonly activeTurnBehavior: ActiveTurnBehavior },
  ): Promise<SendResult> {
    return this.sender.send(this.requireRecord(key), options.activeTurnBehavior);
  }

  /**
   * 往上翻一页，并进共享的窗口：几处同时翻只发一次请求。请求发出后窗口被整段替换过，这一页就扔掉。
   * 没有更老的、或者对话还没建出来时什么都不做。
   * @throws（Promise 失败）取历史失败时的 {@link RemoteError}
   */
  loadOlder(key: ConversationKey): Promise<void> {
    const record = this.requireRecord(key);
    if (record.olderLoad !== undefined) {
      return record.olderLoad;
    }
    const { phase, window } = record.current();
    if (phase !== 'live' || !window.hasOlder || window.start === null) {
      return Promise.resolve();
    }
    record.updateWindow((current) => ({ ...current, isLoadingOlder: true }));
    record.olderLoad = this.fetchOlder(record, window.start).finally(() => {
      record.olderLoad = undefined;
      record.updateWindow((current) => ({ ...current, isLoadingOlder: false }));
    });
    return record.olderLoad;
  }

  /**
   * 停掉一件后台任务，见 sdk 的 `SharedConversations.stopBackgroundWork`。
   * @throws 这个对话没有使用者时；（Promise 失败）host 回的 {@link RemoteError}
   */
  async stopBackgroundWork(key: ConversationKey, itemId: string): Promise<void> {
    const record = this.requireRecord(key);
    await this.agents.call('stopBackgroundWork', { ...record.key, itemId });
  }

  /**
   * 撤回到一条用户消息之前，见 sdk 的 `SharedConversations.rewind`。
   * @throws 这个对话没有使用者时；（Promise 失败）host 回的 {@link RemoteError}
   */
  async rewind(key: ConversationKey, target: RewindTarget): Promise<void> {
    const record = this.requireRecord(key);
    await this.agents.call('rewind', { ...record.key, ...target });
  }

  /**
   * 从这个对话分叉，见 sdk 的 `SharedConversations.fork`。先取历史，取到了才建草稿，失败时不留草稿。
   * @throws 这个对话没有使用者、还没拿到对话本身时；（Promise 失败）host 回的 {@link RemoteError}
   */
  async fork(key: ConversationKey, boundary: Cursor | undefined): Promise<ConversationLease> {
    const record = this.requireRecord(key);
    const { agent } = record.current();
    if (agent === null) {
      throw new Error(`对话 ${key.hostId}/${key.agentId} 还没拿到，分不了叉`);
    }
    const { attachment } = await this.agents.call('forkContext', {
      ...record.key,
      ...(boundary === undefined ? {} : { boundary }),
    });
    return this.createDraft({
      hostId: key.hostId,
      workspaceId: agent.workspaceId,
      choice: {
        provider: agent.provider,
        model: agent.model,
        thinkingOptionId: agent.thinkingOptionId,
        modeId: agent.currentModeId,
      },
      attachments: [attachment],
    });
  }

  /**
   * 看一个子 agent 的过程，见 sdk 的 `SharedConversations.watchSubagent`。
   * @throws 这个对话没有使用者时
   */
  watchSubagent(key: ConversationKey, subagentId: string): SubagentTimelineLease {
    const record = this.requireRecord(key);
    return this.subagentTimelines.acquire({ ...record.key, subagentId });
  }

  /** 用一台 host 上的对话列表，见 sdk 的 `SharedConversations.list`。 */
  list(hostId: HostId, options: AgentListOptions): AgentListLease {
    const { shouldIncludeArchived } = options;
    const directory = this.useDirectory(hostId, shouldIncludeArchived);
    let isReleased = false;
    return {
      current: () => directory.current(),
      subscribe: (listener) => directory.subscribe(listener),
      release: () => {
        if (isReleased) {
          return;
        }
        isReleased = true;
        this.releaseDirectory(hostId, shouldIncludeArchived);
      },
    };
  }

  private async fetchOlder(record: ConversationRecord, requestedStart: Cursor): Promise<void> {
    const page = await this.agents.call('fetchTimeline', {
      ...record.key,
      direction: 'before',
      cursor: requestedStart,
    });
    record.updateWindow((window) => prependOlderPage(window, page, requestedStart) ?? window);
  }

  private addRecord(
    initial: Pick<Conversation, 'hostId' | 'agentId' | 'phase' | 'draft'>,
  ): ConversationRecord {
    const { hostId } = initial;
    const record = new ConversationRecord(
      {
        ...initial,
        agent: null,
        window: EMPTY_WINDOW,
        queue: null,
        backgroundWork: null,
        subagents: null,
        stagedSwitch: null,
      },
      () => this.hosts.get(hostId)?.state,
    );
    this.records.set(recordKeyOf(record.key), record);
    this.useDirectory(hostId, false);
    this.resolveAgent(record);
    return record;
  }

  private lease(record: ConversationRecord, isFull: boolean): ConversationLease {
    record.leases += 1;
    record.fullLeases += isFull ? 1 : 0;
    this.syncSubscriptions(record);
    let isReleased = false;
    return {
      key: record.key,
      release: () => {
        if (isReleased) {
          return;
        }
        isReleased = true;
        record.leases -= 1;
        record.fullLeases -= isFull ? 1 : 0;
        if (record.leases === 0) {
          this.disposeRecord(record);
          return;
        }
        this.syncSubscriptions(record);
      },
    };
  }

  private disposeRecord(record: ConversationRecord): void {
    this.closeFull(record);
    record.isDisposed = true;
    this.records.delete(recordKeyOf(record.key));
    this.releaseDirectory(record.key.hostId, false);
  }

  private directoriesOf(shouldIncludeArchived: boolean): Map<HostId, AgentDirectory> {
    return shouldIncludeArchived ? this.archivedDirectories : this.directories;
  }

  private useDirectory(hostId: HostId, shouldIncludeArchived: boolean): AgentDirectory {
    const directory =
      this.directoriesOf(shouldIncludeArchived).get(hostId) ??
      this.openDirectory(hostId, shouldIncludeArchived);
    directory.users += 1;
    return directory;
  }

  private releaseDirectory(hostId: HostId, shouldIncludeArchived: boolean): void {
    const directories = this.directoriesOf(shouldIncludeArchived);
    const directory = directories.get(hostId);
    if (directory === undefined) {
      return;
    }
    directory.users -= 1;
    if (directory.users === 0) {
      directory.close();
      directories.delete(hostId);
    }
  }

  /** 要全文、对话也在后台时订条目流和排队，否则撤掉；条目留在内存里，再订时从窗口的游标续。 */
  private syncSubscriptions(record: ConversationRecord): void {
    if (record.isDisposed) {
      return;
    }
    const isFullWanted = record.fullLeases > 0 && record.current().phase === 'live';
    if (isFullWanted && record.full === undefined) {
      this.openFull(record);
    }
    if (!isFullWanted) {
      this.closeFull(record);
    }
    record.update();
  }

  private openFull(record: ConversationRecord): void {
    const { hostId, agentId } = record.key;
    const cursor = record.current().window.end ?? undefined;
    record.timeline = 'loading';
    const timeline = this.agents.watch(
      'timeline',
      { hostId, agentId, resumeFrom: cursor },
      {
        onOpening: ({ mode, data, cursor: openedAt }) => {
          record.timeline = 'live';
          record.updateWindow((window) => {
            if (mode === 'snapshot') {
              return replaceWithPage(window, data, openedAt);
            }
            return mergePage(window, data, openedAt);
          });
        },
        onEvent: (event, at) =>
          record.updateWindow((window) => {
            if (event.kind === 'retire') {
              return applyRetirement(window, { fromSeq: event.fromSeq, cursor: at });
            }
            return applyItem(window, event.item, at);
          }),
        onClosed: (error) => this.timelineClosed(record, error),
      },
    );
    record.full = { timeline, ...this.openSideLists(record) };
  }

  // 跟着全文一起订的三份小列表：排队、后台任务、子 agent
  private openSideLists(record: ConversationRecord): Omit<FullSubscriptions, 'timeline'> {
    const ref = record.key;
    const queue = this.agents.watch('queue', ref, {
      onOpening: ({ data }) => record.update({ queue: data }),
      onEvent: (data) => record.update({ queue: data }),
    });
    const backgroundWork = this.agents.watch('backgroundWork', ref, {
      onOpening: ({ data }) => record.update({ backgroundWork: data.items }),
      onEvent: (data) => record.update({ backgroundWork: data.items }),
    });
    const subagents = this.agents.watch('subagents', ref, {
      onOpening: ({ data }) => record.update({ subagents: data.items }),
      onEvent: (event) => {
        const known = record.current().subagents ?? [];
        record.update({ subagents: applySubagentEvent(known, event) });
      },
    });
    return { queue, backgroundWork, subagents };
  }

  private closeFull(record: ConversationRecord): void {
    record.full?.timeline.close();
    record.full?.queue.close();
    record.full?.backgroundWork.close();
    record.full?.subagents.close();
    record.full = undefined;
  }

  private timelineClosed(record: ConversationRecord, error: RemoteError | undefined): void {
    if (error?.code === 'NOT_FOUND') {
      this.markMissing(record);
      return;
    }
    record.timeline = 'error';
    record.update();
  }

  private markMissing(record: ConversationRecord): void {
    record.update({ phase: 'missing' });
    this.syncSubscriptions(record);
  }

  // 带已归档的那份只给列表的使用者看，不喂给各个对话：对话里的归档状态由不带归档的那份和按 id 查来定
  private openDirectory(hostId: HostId, shouldIncludeArchived: boolean): AgentDirectory {
    const listener = shouldIncludeArchived
      ? undefined
      : {
          onLoaded: () => this.recordsOn(hostId).forEach((record) => this.resolveAgent(record)),
          onUpsert: (agent: Agent) =>
            this.records.get(recordKeyOf({ hostId, agentId: agent.id }))?.setAgent(agent),
          onRemove: (agentId: AgentId) => this.agentRemoved({ hostId, agentId }),
        };
    const directory = new AgentDirectory(this.agents, { hostId, shouldIncludeArchived, listener });
    this.directoriesOf(shouldIncludeArchived).set(hostId, directory);
    return directory;
  }

  private recordsOn(hostId: HostId): ConversationRecord[] {
    return [...this.records.values()].filter((record) => record.key.hostId === hostId);
  }

  /** 列表里有就用列表里的；列表到了却没有它（归档了，或者后台没有），按 id 查一次。 */
  private resolveAgent(record: ConversationRecord): void {
    const directory = this.directories.get(record.key.hostId);
    if (directory === undefined || !directory.isLoaded()) {
      return;
    }
    const listed: Agent | undefined = directory.get(record.key.agentId);
    if (listed !== undefined) {
      record.setAgent(listed);
      return;
    }
    this.lookUpAgent(record);
  }

  private agentRemoved(key: { readonly hostId: HostId; readonly agentId: AgentId }): void {
    const record = this.records.get(recordKeyOf(key));
    if (record !== undefined) {
      this.lookUpAgent(record);
    }
  }

  private lookUpAgent(record: ConversationRecord): void {
    if (record.current().phase !== 'live' || record.isLookingUpAgent) {
      return;
    }
    record.isLookingUpAgent = true;
    void this.agents
      .call('get', record.key)
      .then(
        (agent) => record.setAgent(agent),
        (error: unknown) => {
          if (error instanceof RemoteError && error.code === 'NOT_FOUND') {
            this.markMissing(record);
          }
          // 别的错误（断线、服务不可用）不用管：连上以后列表会再来一次整份，到时再查
        },
      )
      .finally(() => {
        record.isLookingUpAgent = false;
      });
  }

  private hostsChanged(): void {
    for (const record of this.records.values()) {
      record.update();
      this.sender.checkCreate(record);
    }
    this.subagentTimelines.connectionChanged();
  }

  private requireRecord(key: ConversationKey): ConversationRecord {
    const record = this.records.get(recordKeyOf(key));
    if (record === undefined) {
      throw new Error(`对话 ${key.hostId}/${key.agentId} 没有使用者，先 acquire`);
    }
    return record;
  }
}
