import type {
  Agent,
  AgentId,
  ChatItem,
  Cursor,
  HostId,
  ProviderChoice,
  QueueState,
  UserMessageInput,
  WorkspaceId,
} from '@openatelier/protocol';

/** 一个对话在客户端里的身份：哪台 host 上的哪个对话。 */
export interface ConversationKey {
  readonly hostId: HostId;
  readonly agentId: AgentId;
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
  readonly data: { readonly text: string; readonly messageId: string };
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

/** 草稿里的一张图片：base64 和类型，跟发消息时的一样。 */
export type DraftImage = NonNullable<UserMessageInput['images']>[number];

/**
 * 输入框的草稿：同一个客户端里同一个对话一份，几处的输入框内容同步。目录和提供方选择只在草稿阶段有，
 * 建出来以后看 `agent`。这一版只放在内存里，刷新就没了。
 */
export interface ConversationDraft {
  readonly text: string;
  readonly images: readonly DraftImage[];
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
  readonly draft: ConversationDraft;
  /** 暂存的换提供方：只在这个客户端的内存里，下一条消息发出时一起提交。 */
  readonly stagedSwitch: ProviderChoice | null;
  readonly sync: ConversationSync;
}

/** 使用者手里的一份引用：用完调 `release`，最后一个使用者放手时这个对话的订阅和内存都释放。 */
export interface ConversationLease {
  readonly key: ConversationKey;
  /** 放手；可以调多次，只算一次。 */
  release(): void;
}

/** `send` 的结果：建出了对话、直接发出、排进队列、换好提供方并发出。 */
export type SendResult = 'created' | 'sent' | 'queued' | 'switched';
