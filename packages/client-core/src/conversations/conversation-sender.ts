import {
  RemoteError,
  type ActiveTurnBehavior,
  type Agent,
  type agentsContract,
  type ErrorCode,
  type HostId,
  type StoredFile,
  type UserMessageInput,
} from '@openatelier/protocol';
import type { SendResult, ServiceProxy } from '@openatelier/sdk';
import type { ConversationRecord, CreateInput, SentContent } from './conversation-record.ts';
import { addLocalMessage, markLocalMessageSent, removeLocalMessage } from './timeline-window.ts';

/** 发送要用的东西：对话服务的代理、生成 id、问这台 host 在不在线、建出来以后让服务开订阅。 */
export interface SenderOptions {
  readonly agents: ServiceProxy<typeof agentsContract>;
  readonly randomUUID: () => string;
  readonly isOnline: (hostId: HostId) => boolean;
  readonly onCreated: (record: ConversationRecord) => void;
}

function isRemoteError(error: unknown, code: ErrorCode): boolean {
  return error instanceof RemoteError && error.code === code;
}

function refuse(code: ErrorCode, message: string): RemoteError {
  return new RemoteError({ code, message });
}

function messageOf(messageId: string, content: SentContent): UserMessageInput {
  return {
    messageId,
    text: content.text,
    ...(content.attachments.length === 0 ? {} : { attachments: [...content.attachments] }),
  };
}

/**
 * 照内部引擎的输入框：发的时候先把文字和附件从草稿里拿走（界面上输入框马上清空、本地消息马上出现），
 * 文字两头的空白去掉；没有文字也没有附件时不发。
 */
function takeContent(record: ConversationRecord): SentContent {
  const { draft } = record.current();
  const text = draft.text.trim();
  if (text === '' && draft.attachments.length === 0) {
    throw refuse('INVALID_INPUT', '没有要发的内容');
  }
  record.draftRevision += 1;
  record.update({ draft: { ...draft, text: '', attachments: [] } });
  return { text, attachments: draft.attachments, revision: record.draftRevision };
}

/** 没发成：把文字放回草稿。发送期间有人又改过草稿就不放，免得盖掉新写的。 */
function restoreContent(record: ConversationRecord, content: SentContent): void {
  if (record.draftRevision !== content.revision) {
    return;
  }
  const { draft } = record.current();
  const { text, attachments } = content;
  record.update({ draft: { ...draft, text, attachments } });
}

// 随消息发的图片：引擎存下的那几份（回声上的 images 跟它一样）
function imagesOf(message: UserMessageInput): StoredFile[] {
  return (message.attachments ?? []).flatMap((attachment) => {
    if (attachment.kind !== 'uploadedFile' || attachment.role !== 'image') {
      return [];
    }
    const { id, name, mimeType, size, path } = attachment;
    return [{ id, name, mimeType, size, path }];
  });
}

function showLocalMessage(record: ConversationRecord, message: UserMessageInput): void {
  const local = {
    messageId: message.messageId,
    text: message.text,
    images: imagesOf(message),
    at: new Date().toISOString(),
  };
  record.updateWindow((window) => addLocalMessage(window, local));
}

/**
 * 发消息：草稿时建对话，有暂存的切换时换提供方，否则直接发。行为照内部引擎的客户端：
 * 自己的消息立即出现一条「发送中」；host 收下了标成「已发」等回声；排进队列或者失败时去掉它，失败时文字回到草稿。
 */
export class ConversationSender {
  private readonly options: SenderOptions;

  constructor(options: SenderOptions) {
    this.options = options;
  }

  /** 按对话现在的阶段发。 */
  send(record: ConversationRecord, activeTurnBehavior: ActiveTurnBehavior): Promise<SendResult> {
    const { phase } = record.current();
    if (phase === 'draft') {
      return this.create(record);
    }
    if (phase === 'creating') {
      return Promise.reject(refuse('CONFLICT', '这个对话正在建，等它建好再发'));
    }
    if (phase === 'missing') {
      return Promise.reject(refuse('NOT_FOUND', '后台没有这个对话'));
    }
    return this.sendToAgent(record, activeTurnBehavior);
  }

  /** 建对话的结果不明、现在连上了：先查后台有没有，有就算建成，没有就用同一份请求重发。 */
  checkCreate(record: ConversationRecord): void {
    const canCheck =
      record.isCreateOutcomeUnknown &&
      !record.isCheckingCreate &&
      !record.isDisposed &&
      this.options.isOnline(record.key.hostId);
    if (!canCheck) {
      return;
    }
    record.isCheckingCreate = true;
    record.isCreateOutcomeUnknown = false;
    void this.resolveCreate(record).finally(() => {
      record.isCheckingCreate = false;
    });
  }

  private async create(record: ConversationRecord): Promise<SendResult> {
    const { workspaceId, choice } = record.current().draft;
    if (choice === null) {
      throw refuse('INVALID_INPUT', '先选一个提供方');
    }
    const content = takeContent(record);
    // 同一份草稿每次都用同一个 messageId：重试时 host 和内部引擎按它和 agentId 认出是同一次
    record.createMessageId ??= this.options.randomUUID();
    const input: CreateInput = {
      ...choice,
      agentId: record.key.agentId,
      // 没选目录就不带：host 给这个对话建一个私有目录（需求 0033），agent对话树把它放进「对话」分区
      ...(workspaceId === null ? {} : { workspaceId }),
      message: messageOf(record.createMessageId, content),
    };
    record.createAttempt = { input, content };
    record.update({ phase: 'creating' });
    showLocalMessage(record, input.message);
    try {
      const agent = await this.options.agents.call('create', {
        ...input,
        hostId: record.key.hostId,
      });
      this.finishCreate(record, agent);
      return 'created';
    } catch (error) {
      if (isRemoteError(error, 'UNKNOWN_OUTCOME')) {
        record.isCreateOutcomeUnknown = true;
        this.checkCreate(record);
      } else {
        this.abandonCreate(record);
      }
      throw error;
    }
  }

  private async resolveCreate(record: ConversationRecord): Promise<void> {
    const attempt = record.createAttempt;
    if (attempt === undefined) {
      return;
    }
    const { hostId, agentId } = record.key;
    try {
      const existing = await this.options.agents.call('get', { hostId, agentId }).catch((error) => {
        if (isRemoteError(error, 'NOT_FOUND')) {
          return undefined;
        }
        throw error;
      });
      const created =
        existing ?? (await this.options.agents.call('create', { ...attempt.input, hostId }));
      this.finishCreate(record, created);
    } catch (error) {
      const isStillUnknown =
        isRemoteError(error, 'UNKNOWN_OUTCOME') || isRemoteError(error, 'UNAVAILABLE');
      if (isStillUnknown) {
        // 又没连上：等下一次连上再查
        record.isCreateOutcomeUnknown = true;
        return;
      }
      this.abandonCreate(record);
    }
  }

  private finishCreate(record: ConversationRecord, agent: Agent): void {
    const messageId = record.createAttempt?.input.message.messageId;
    record.createAttempt = undefined;
    record.createMessageId = undefined;
    const { draft } = record.current();
    record.update({ phase: 'live', draft: { ...draft, workspaceId: null, choice: null } });
    record.setAgent(agent);
    if (messageId !== undefined) {
      record.updateWindow((window) => markLocalMessageSent(window, messageId));
    }
    this.options.onCreated(record);
  }

  /** 没建成：回到草稿，「发送中」那条去掉，文字放回去，可以用同一个 agentId 和 messageId 再发。 */
  private abandonCreate(record: ConversationRecord): void {
    const attempt = record.createAttempt;
    record.createAttempt = undefined;
    record.update({ phase: 'draft' });
    if (attempt === undefined) {
      return;
    }
    const messageId = attempt.input.message.messageId;
    record.updateWindow((window) => removeLocalMessage(window, messageId));
    restoreContent(record, attempt.content);
  }

  private async sendToAgent(
    record: ConversationRecord,
    activeTurnBehavior: ActiveTurnBehavior,
  ): Promise<SendResult> {
    const content = takeContent(record);
    const message = messageOf(this.options.randomUUID(), content);
    showLocalMessage(record, message);
    try {
      const result = await this.deliver(record, { message, activeTurnBehavior });
      record.updateWindow((window) => {
        if (result === 'queued') {
          return removeLocalMessage(window, message.messageId);
        }
        return markLocalMessageSent(window, message.messageId);
      });
      return result;
    } catch (error) {
      record.updateWindow((window) => removeLocalMessage(window, message.messageId));
      restoreContent(record, content);
      throw error;
    }
  }

  /**
   * 有暂存的切换（目标不是现在的提供方）就换提供方并把消息交给新的提供方，否则直接发。照内部引擎：
   * 运行中提交的切换排到这一轮之后；提交后只在暂存没被改过时清掉它，改过的留给下一次。
   */
  private async deliver(
    record: ConversationRecord,
    request: {
      readonly message: UserMessageInput;
      readonly activeTurnBehavior: ActiveTurnBehavior;
    },
  ): Promise<'sent' | 'queued' | 'switched'> {
    const { hostId, agentId } = record.key;
    const { agent, stagedSwitch } = record.current();
    const isSwitchStaged = stagedSwitch !== null && stagedSwitch.provider !== agent?.provider;
    if (!isSwitchStaged) {
      const output = await this.options.agents.call('send', { hostId, agentId, ...request });
      return output.deliveryStatus;
    }
    const whileRunning =
      agent?.status === 'running' ? { activeTurnBehavior: 'queue' as const } : {};
    const output = await this.options.agents.call('switchProvider', {
      ...stagedSwitch,
      ...whileRunning,
      hostId,
      agentId,
      message: request.message,
    });
    if (record.current().stagedSwitch === stagedSwitch) {
      record.update({ stagedSwitch: null });
    }
    if (output.deliveryStatus === 'switched') {
      record.setAgent(output.agent);
    }
    return output.deliveryStatus;
  }
}
