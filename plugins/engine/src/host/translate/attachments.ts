import type { AgentId, ChatHistoryAttachment, MessageAttachment } from '@openatelier/sdk';
import type { EngineForkContext } from './engine-shapes.ts';

// 引擎认一段历史的标记：带着它的文字附件，引擎当成「从别的对话带来的历史」交给模型
const CHAT_HISTORY_CONTEXT = 'chat_history';

/**
 * 消息带的附件 → 引擎请求里的 `attachments`；没有附件时不带这一项。一段历史交回引擎时是它的文字附件，
 * 条数和来源对话是我们自己记的，不往引擎送。
 */
export function toEngineAttachments(attachments: readonly MessageAttachment[] | undefined) {
  if (attachments === undefined || attachments.length === 0) {
    return {};
  }
  return {
    attachments: attachments.map((attachment) => ({
      type: 'text' as const,
      mimeType: 'text/plain' as const,
      contextKind: CHAT_HISTORY_CONTEXT,
      title: attachment.title,
      text: attachment.text,
    })),
  };
}

/** 引擎取来的那段历史 → 一段 `chatHistory`，补上来源对话；引擎没给附件时返回 `undefined`。 */
export function toChatHistory(
  context: EngineForkContext,
  sourceAgentId: AgentId,
): ChatHistoryAttachment | undefined {
  if (context.attachment === null) {
    return undefined;
  }
  return {
    kind: 'chatHistory',
    title: context.attachment.title ?? null,
    text: context.attachment.text,
    itemCount: context.itemCount,
    sourceAgentId,
  };
}
