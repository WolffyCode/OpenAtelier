import type {
  ActiveTurnBehavior,
  Agent,
  AgentId,
  AttachmentSource,
  BackgroundWorkItem,
  ChatItem,
  Cursor,
  HostId,
  ProviderChoice,
  MessageAttachment,
  QueueState,
  RewindMode,
  StoredFile,
  Subagent,
  WorkspaceId,
} from '@openatelier/protocol';

/** 一个对话在客户端里的身份：哪台 host 上的哪个对话。 */
export interface ConversationKey {
  readonly hostId: HostId;
  readonly agentId: AgentId;
}

/**
 * 打开一个对话的场景：`target` 是 {@link ConversationKey}。核心定义、放在核心保留的命名空间里，发的一方（agent对话树打开对话、
 * agent对话框分叉）和接的一方（agent对话框）都只认它，谁也不用认得谁。
 */
export const AGENT_SCENE = 'openatelier.core/agent';

/** 撤回到哪一条用户消息之前（那条消息条目上的 `messageId`）、撤哪一种。 */
export interface RewindTarget {
  readonly messageId: string;
  readonly mode: RewindMode;
}

/**
 * 对话处在哪一步：`draft` 草稿（后台还没有）、`creating` 正在建、`live` 后台有、`missing` 后台没有
 * （没建成过的草稿刷新后、或者对话被删了）。
 */
export type ConversationPhase = 'draft' | 'creating' | 'live' | 'missing';

/**
 * 自己刚发、还没等到回声的消息。照内部引擎的客户端：发出去就先显示；回声的 `message.user` 带着同一个
 * `messageId` 到了就换成那一条；host 收下了却一直没回声的也留着，不丢。`position` 为 `null` 是它跟条目的区别。
 */
export interface LocalUserMessage {
  /** `local:<messageId>`。 */
  readonly id: string;
  readonly kind: 'message.user';
  /** 发出的时间。 */
  readonly at: string;
  readonly position: null;
  /** 跟回声的 `message.user` 一样：随它发的图片在 `images` 里（引擎存下的那份），没有图片时不带。 */
  readonly data: {
    readonly text: string;
    readonly messageId: string;
    readonly images?: readonly StoredFile[];
  };
  /** `sending` 请求还没回；`sent` host 收下了，还在等回声。 */
  readonly delivery: 'sending' | 'sent';
}

/** 条目窗口里的一行：host 的条目，或者自己刚发的消息。 */
export type ConversationItem = ChatItem | LocalUserMessage;

/**
 * 已经拿到的那一段条目。host 的条目按 `position.seqStart` 排，同一条按 `id` 原地替换；自己刚发、还没回声的排在最后。
 * 同一个客户端里开着这个对话的几处共用这一份：一处往上翻拿到的老条目，别处也直接有。
 */
export interface ConversationWindow {
  /** 条目流的 `epoch`；还没拿到过条目为 `null`。 */
  readonly epoch: string | null;
  readonly items: readonly ConversationItem[];
  /** 最老那一条的游标，往上翻从这里取；没有时为 `null`。 */
  readonly start: Cursor | null;
  /** 订阅手里的游标：看不见以后又看得见时从这里续。 */
  readonly end: Cursor | null;
  readonly hasOlder: boolean;
  readonly isLoadingOlder: boolean;
}

/**
 * 输入框的草稿：同一个客户端里同一个对话一份，几处的输入框内容同步。目录和提供方选择只在草稿阶段有，
 * 建出来以后看 `agent`。这一版只放在内存里，刷新就没了。
 */
export interface ConversationDraft {
  readonly text: string;
  /**
   * 随下一条消息带的附件：分叉带来的一段历史、交给引擎存好的文件和图片（{@link SharedConversations.attach}）。
   * 发出去时跟文字一起从草稿里拿走；给空数组就是全去掉，去掉一个就给去掉它以后的那一组。
   */
  readonly attachments: readonly MessageAttachment[];
  readonly workspaceId: WorkspaceId | null;
  readonly choice: ProviderChoice | null;
}

/** 全文同步得怎样：没人要全文（`idle`）、在订（`loading`）、在推（`live`）、断线（`offline`）、被拒（`error`）。 */
export type ConversationSync = 'idle' | 'loading' | 'live' | 'offline' | 'error';

/** 一个对话的共享数据：只读快照，变了换一个新对象。 */
export interface Conversation {
  readonly hostId: HostId;
  readonly agentId: AgentId;
  readonly phase: ConversationPhase;
  /** 对话本身（标题、状态、提供方、待处理请求……）；草稿、还没查到时为 `null`。 */
  readonly agent: Agent | null;
  readonly window: ConversationWindow;
  /** 排队；没人要全文、还没拿到时为 `null`。 */
  readonly queue: QueueState | null;
  /** 留在后台跑的事；没人要全文、还没拿到时为 `null`。 */
  readonly backgroundWork: readonly BackgroundWorkItem[] | null;
  /** CLI 自己起的子 agent；没人要全文、还没拿到时为 `null`。看其中一个的过程用 `watchSubagent`。 */
  readonly subagents: readonly Subagent[] | null;
  readonly draft: ConversationDraft;
  /** 暂存的换提供方：只在这个客户端的内存里，下一条消息发出时一起提交。 */
  readonly stagedSwitch: ProviderChoice | null;
  readonly sync: ConversationSync;
}

/**
 * 一个子 agent 自己的过程：一个只读的窗口，跟对话的 `window` 一样（条目按先后排、两头的游标、还有没有更老的），
 * 只是没有本地消息——子 agent 不能发消息。`sync` 没有 `idle`：有人看才有这一份。
 */
export interface SubagentTimeline {
  readonly window: ConversationWindow;
  readonly sync: Exclude<ConversationSync, 'idle'>;
}

/** 看一个子 agent 的过程的一份引用：用完调 `release`，最后一处放手时这条订阅就撤掉。 */
export interface SubagentTimelineLease {
  /** 现在的样子；变了换一个新对象。 */
  current(): SubagentTimeline;
  /** 变了就叫一声；返回退订的函数。 */
  subscribe(listener: () => void): () => void;
  /**
   * 往上翻一页；已经在翻时返回那一次的结果，没有更老的时什么都不做。
   * @throws（Promise 失败）取历史失败时的 `RemoteError`
   */
  loadOlder(): Promise<void>;
  /** 放手；可以调多次，只算一次。 */
  release(): void;
}

/** 使用者手里的一份引用：用完调 `release`，最后一个使用者放手时这个对话的订阅和内存都释放。 */
export interface ConversationLease {
  readonly key: ConversationKey;
  /** 放手；可以调多次，只算一次。 */
  release(): void;
}

/** `send` 的结果：建出了对话、直接发出、排进队列、换好提供方并发出。 */
export type SendResult = 'created' | 'sent' | 'queued' | 'switched';

/** 新建草稿时可以先给的东西：目录和提供方选择都能先空着；提供方发第一条之前要定，目录一直不选就建在私有目录里。 */
export interface NewDraftInput {
  readonly hostId: HostId;
  readonly workspaceId?: WorkspaceId | null;
  readonly choice?: ProviderChoice | null;
  readonly attachments?: readonly MessageAttachment[];
}

/** 列表要不要带已归档的对话。 */
export interface AgentListOptions {
  readonly shouldIncludeArchived: boolean;
}

/** 一台 host 上的对话列表此刻的样子，变化时换一个新对象。 */
export interface AgentListView {
  /** 拿到过整份没有；没拿到之前什么都说不准，界面显示骨架，不显示「没有对话」。 */
  readonly isLoaded: boolean;
  /** 按 host 给的顺序；分组、排序、搜索由使用方自己做。 */
  readonly agents: readonly Agent[];
}

/** 使用者手里的一份列表引用：看、订变化，用完放手；最后一个使用者放手时撤掉订阅。 */
export interface AgentListLease {
  current(): AgentListView;
  /** 列表变了就调 `listener`；返回取消的函数。 */
  subscribe(listener: () => void): () => void;
  /** 放手；可以调多次，只算一次。 */
  release(): void;
}

/**
 * 共享对话数据 `ctx.conversations`：同一个客户端里每个对话（按 hostId 和 agentId）一份，几处使用者共用，
 * 引用计数，最后一个使用者放手时释放。只在至少一个使用者要全文时才订条目流、排队、后台任务和子 agent；对话本身来自
 * 每台 host 一条的 `agents.list` 订阅。草稿、暂存的换提供方只在这个客户端的内存里。
 */
export interface SharedConversations {
  /**
   * 新建一份草稿：客户端先生成对话的 id（UUID），发第一条消息时连同它一起建出来。返回的引用由调用方放手；
   * 把 `key` 交给要显示它的地方，那边在模型的 `create` 或 `start` 里自己 {@link SharedConversations.acquire}。
   * 用 `ctx.open.request` 打开 agent对话框时，等它回来再放手：它回来时 agent对话框的模型已经建好、接住了引用。
   * 最后一个引用放手时草稿就没了。
   */
  createDraft(input: NewDraftInput): ConversationLease;
  /**
   * 用一个对话：拿到一份引用，用完放手。`isFull` 为真表示要全文（条目和排队），比如 agent对话框看得见时；
   * 只要标题、状态时给 `false`。客户端没见过的对话当作后台有的打开，查不到时变成 `missing`。
   */
  acquire(key: ConversationKey, options: { readonly isFull: boolean }): ConversationLease;
  /** 一个对话现在的样子；没有使用者时返回 `undefined`。 */
  get(key: ConversationKey): Conversation | undefined;
  /**
   * 对话变了就调 `listener`；返回取消的函数。
   * @throws 这个对话没有使用者时（先 acquire）
   */
  subscribe(key: ConversationKey, listener: () => void): () => void;
  /**
   * 改草稿：文字、附件随时能改，几处的输入框共用这一份；目录和提供方选择只在草稿阶段能改。
   * @throws 这个对话没有使用者，或者不是草稿却要改目录、提供方时
   */
  setDraft(key: ConversationKey, patch: Partial<ConversationDraft>): void;
  /**
   * 把文件交给这个对话所在的 host 上的内部引擎存一份，加到草稿附件的最后（需求 0064）：`path` 是那台 host 上的文件
   * （用文件选择器在那台上选），`data` 是 base64（比如粘贴的图片）。几个按给的顺序一个个交，都交好了才一起加进草稿；
   * 有一个失败就整批不加。交的时候对话被放手了就不加。png、jpeg、gif、webp 当图片，别的当文件。
   * @throws 这个对话没有使用者时；（Promise 失败）`RemoteError`：太大（`path` 的超过 50MB、`data` 的超过 32MB，
   * `INVALID_INPUT`，`details.reason` 为 `tooLarge`）、不是文件（`INVALID_INPUT`，`notFile`）、不存在（`NOT_FOUND`），以及调用本身的错误
   */
  attach(key: ConversationKey, sources: readonly AttachmentSource[]): Promise<void>;
  /**
   * 暂存换提供方：不马上换，下一条消息发出时一起提交。给 `null` 或者选回对话现在的提供方就是取消；
   * 对话在别处已经换到了这个提供方时自动作废。
   * @throws 这个对话没有使用者，或者还没建出来时（草稿直接改 `choice`）
   */
  stageSwitch(key: ConversationKey, choice: ProviderChoice | null): void;
  /**
   * 把草稿里的文字和附件发出去（有文字或者有附件才发，照内部引擎）。草稿时建对话（失败回到草稿、文字还在；结果不明时连上后先查再决定）；
   * 有暂存的切换时换提供方；否则直接发，运行中怎么办由 `activeTurnBehavior` 明确给出。
   * 草稿没选目录时建对话不带目录，host 给它建一个私有目录（目录的 `kind` 是 `private`）。
   * @throws（Promise 失败）`RemoteError`：没有内容、没选提供方（`INVALID_INPUT`），正在建（`CONFLICT`），
   * 以及调用本身的错误（`UNAVAILABLE`、`UNKNOWN_OUTCOME`、host 回的错误）
   */
  send(
    key: ConversationKey,
    options: { readonly activeTurnBehavior: ActiveTurnBehavior },
  ): Promise<SendResult>;
  /**
   * 往上翻一页，并进共享的窗口：几处同时翻只发一次请求。请求发出后窗口被整段替换过，这一页就扔掉。
   * 没有更老的、或者对话还没建出来时什么都不做。
   * @throws（Promise 失败）取历史失败时的 `RemoteError`
   */
  loadOlder(key: ConversationKey): Promise<void>;
  /**
   * 停掉一件后台任务（`backgroundWork` 里的一项）；停了以后那份列表跟着变。
   * @throws 这个对话没有使用者时；（Promise 失败）`RemoteError`：没有这一项（`NOT_FOUND`）、
   * 不能停或没停成（`CONFLICT`），以及调用本身的错误
   */
  stopBackgroundWork(key: ConversationKey, itemId: string): Promise<void>;
  /**
   * 撤回到一条用户消息之前：只撤对话、只把文件改回去，或者两样一起（这个对话支持哪几种见 `agent.rewind`）。
   * 正在跑的回合先停掉。撤了对话以后，这条消息和它后面的条目从 `window` 里离开，开在几处的同一个对话一起变；
   * 把这条消息的文字放回输入框是调用方的事。
   * @throws 这个对话没有使用者时；（Promise 失败）`RemoteError`：对话不存在（`NOT_FOUND`）、这个 CLI 不支持
   * 这一种（`CONFLICT`，`details.reason` 为 `unsupported`）、没撤成（`CONFLICT`，`details.reason` 为
   * `rejected`），以及调用本身的错误
   */
  rewind(key: ConversationKey, target: RewindTarget): Promise<void>;
  /**
   * 从这个对话分叉：取到 `boundary`（一条条目的位置：它的 `position.epoch` 和 `position.seqEnd`）为止的历史，
   * 新建一份草稿——同一台 host、同一个目录，CLI、模型、强度、模式跟这个对话现在的一样，附件是那段历史——
   * 回这份草稿的引用（由调用方放手）。不给 `boundary` 就是到现在为止，包括正在流出来的回复。
   * @throws 这个对话没有使用者、还没拿到对话本身时；（Promise 失败）`RemoteError`：取不到历史（`CONFLICT`），
   * 以及调用本身的错误。失败时不留草稿
   */
  fork(key: ConversationKey, boundary: Cursor | undefined): Promise<ConversationLease>;
  /**
   * 看一个子 agent 自己的过程（`subagents` 里的一个）：几处看同一个共用一条订阅，开着的时候跟着长。只读。
   * host 说没有这个子 agent 时那一份的 `sync` 是 `error`。
   * @throws 这个对话没有使用者时
   */
  watchSubagent(key: ConversationKey, subagentId: string): SubagentTimelineLease;
  /**
   * 用一台 host 上的对话列表：不带已归档的那份所有使用者共用（就是每个对话背后的那条订阅），带已归档的另开一条，
   * 也是共用、按引用计数。还没连上过这台 host 时先挂着，连上了再订。
   */
  list(hostId: HostId, options: AgentListOptions): AgentListLease;
}

declare module 'cordis' {
  interface Context {
    conversations: SharedConversations;
  }
}
