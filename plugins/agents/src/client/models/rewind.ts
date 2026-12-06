import type { Agent, ConversationItem, RewindMode } from '@openatelier/sdk';

const MODES: readonly RewindMode[] = ['conversation', 'files', 'both'];

/** 现在能撤回什么：有哪几种，哪些消息能撤，最后一条是哪个。 */
export interface RewindOptions {
  readonly modes: readonly RewindMode[];
  readonly messageIds: ReadonlySet<string>;
  readonly latestMessageId: string | null;
}

const NOTHING: RewindOptions = { modes: [], messageIds: new Set(), latestMessageId: null };

/**
 * 能撤回的消息：自己发的、已经送到的、有字的；换过 CLI 的只有换了以后发的（前面的在上一个 CLI 的会话里，撤不动）。
 * 对话还没建出来、这个 CLI 一种都不支持时什么都不能撤。
 */
export function rewindOptionsOf(
  agent: Agent | null,
  items: readonly ConversationItem[],
): RewindOptions {
  const modes = agent === null ? [] : MODES.filter((mode) => agent.rewind[mode]);
  if (modes.length === 0) {
    return NOTHING;
  }
  const lastSwitch = items.findLastIndex((item) => item.kind === 'providerSwitch');
  const messageIds = items.slice(lastSwitch + 1).flatMap((item) => {
    const isDelivered = item.kind === 'message.user' && item.position !== null;
    const { messageId, text } = isDelivered ? item.data : { messageId: null, text: '' };
    return messageId === null || text.trim() === '' ? [] : [messageId];
  });
  return { modes, messageIds: new Set(messageIds), latestMessageId: messageIds.at(-1) ?? null };
}

/** 撤掉以后该放回输入框的字；只撤文件的、输入框里已经有字的不放，返回 `null`。 */
export function restoredTextOf(
  mode: RewindMode,
  messageText: string,
  draftText: string,
): string | null {
  const isConversationKept = mode === 'files';
  return isConversationKept || draftText.trim() !== '' ? null : messageText;
}
