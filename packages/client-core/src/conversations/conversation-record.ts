import type { Agent, RpcInput, agentsContract } from '@openatelier/protocol';
import { createChangeNotifier } from '../notifier.ts';
import type {
  Conversation,
  ConversationKey,
  ConversationSync,
  ConversationWindow,
  DraftImage,
  HostConnectionState,
  MessageAttachment,
  TopicHandle,
} from '@openatelier/sdk';

/** 建对话的入参（不带 `hostId`）。 */
export type CreateInput = RpcInput<(typeof agentsContract)['methods']['create']>;

/** 从草稿里拿走、要发出去的内容，以及拿走时草稿改到第几版：失败时只在这之后没人改过才放回去。 */
export interface SentContent {
  readonly text: string;
  readonly images: readonly DraftImage[];
  readonly attachments: readonly MessageAttachment[];
  readonly revision: number;
}

/** 正在建的那一次：结果不明后重发用同一份请求，没建成时把内容放回草稿。 */
interface CreateAttempt {
  readonly input: CreateInput;
  readonly content: SentContent;
}

/** 全文那四条订阅：条目流、排队、后台任务、子 agent。 */
export interface FullSubscriptions {
  readonly timeline: TopicHandle;
  readonly queue: TopicHandle;
  readonly backgroundWork: TopicHandle;
  readonly subagents: TopicHandle;
}

type ConversationPatch = Partial<Omit<Conversation, 'hostId' | 'agentId' | 'sync'>>;

/** 快照里会变的字段：比较前后两份时只看它们。 */
const CHANGING_FIELDS = [
  'phase',
  'agent',
  'window',
  'queue',
  'backgroundWork',
  'subagents',
  'draft',
  'stagedSwitch',
  'sync',
] as const satisfies readonly (keyof Conversation)[];

/**
 * 一个对话在服务里的全部状态：发出去的只读快照，加上引用计数、订阅句柄、建对话的进度这些不对外的东西。
 * 快照变了才通知监听者。
 */
export class ConversationRecord {
  readonly key: ConversationKey;
  leases = 0;
  fullLeases = 0;
  full: FullSubscriptions | undefined;
  timeline: 'loading' | 'live' | 'error' = 'loading';
  /** 草稿每改一次加一：发送失败要把文字放回去时，只在这期间没人改过草稿才放。 */
  draftRevision = 0;
  /** 这份草稿建对话用的 `messageId`：第一次发时生成，没建成再发也用它，建成后清掉。 */
  createMessageId: string | undefined;
  createAttempt: CreateAttempt | undefined;
  /** 建对话的结果不明，要等连上以后先查再决定。 */
  isCreateOutcomeUnknown = false;
  isCheckingCreate = false;
  isLookingUpAgent = false;
  olderLoad: Promise<void> | undefined;
  isDisposed = false;
  private snapshot: Conversation;
  private readonly changes = createChangeNotifier();
  private readonly connectionState: () => HostConnectionState | undefined;

  constructor(
    initial: Omit<Conversation, 'sync'>,
    connectionState: () => HostConnectionState | undefined,
  ) {
    this.key = { hostId: initial.hostId, agentId: initial.agentId };
    this.connectionState = connectionState;
    // 刚建出来时还没人要全文
    this.snapshot = { ...initial, sync: 'idle' };
  }

  /** 现在的快照。 */
  current(): Conversation {
    return this.snapshot;
  }

  /** 快照变了就调 `listener`；返回取消的函数。 */
  subscribe(listener: () => void): () => void {
    return this.changes.subscribe(listener);
  }

  /** 改快照；`sync` 每次按现在的情况重算。 */
  update(patch: ConversationPatch = {}): void {
    if (this.isDisposed) {
      return;
    }
    const next = { ...this.snapshot, ...patch };
    const updated = { ...next, sync: this.syncOf(next) };
    const isChanged = CHANGING_FIELDS.some((field) => this.snapshot[field] !== updated[field]);
    if (!isChanged) {
      return;
    }
    this.snapshot = updated;
    this.changes.notify();
  }

  /** 改条目窗口。 */
  updateWindow(change: (window: ConversationWindow) => ConversationWindow): void {
    this.update({ window: change(this.snapshot.window) });
  }

  /** 拿到了对话本身。暂存的切换要换到的就是它现在的提供方时自动作废（比如在别处已经换过去了）。 */
  setAgent(agent: Agent): void {
    const staged = this.snapshot.stagedSwitch;
    const isStagedReached = staged !== null && staged.provider === agent.provider;
    this.update({ agent, stagedSwitch: isStagedReached ? null : staged });
  }

  private syncOf(conversation: Conversation): ConversationSync {
    if (this.fullLeases === 0 || conversation.phase !== 'live') {
      return 'idle';
    }
    if (this.connectionState() !== 'online') {
      return 'offline';
    }
    return this.timeline;
  }
}
