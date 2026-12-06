import type {
  AgentId,
  ChatHistoryAttachment,
  MessageAttachment,
  UploadedFileAttachment,
} from '@openatelier/sdk';
import {
  engineUploadedFileSchema,
  type EngineForkContext,
  type EngineUploadedFile,
} from './engine-shapes.ts';

// 引擎认一段历史的标记：带着它的文字附件，引擎当成「从别的对话带来的历史」交给模型
const CHAT_HISTORY_CONTEXT = 'chat_history';

function toEngineAttachment(attachment: MessageAttachment) {
  if (attachment.kind === 'chatHistory') {
    return {
      type: 'text' as const,
      mimeType: 'text/plain' as const,
      contextKind: CHAT_HISTORY_CONTEXT,
      title: attachment.title,
      text: attachment.text,
    };
  }
  const { id, name, mimeType, size, path } = attachment;
  const file = { type: 'uploaded_file' as const, id, fileName: name, mimeType, size, path };
  // 引擎只认 image 这一种角色：带着它的当图片交给模型，不带的只把路径、类型、大小写给模型
  return attachment.role === 'image' ? { ...file, role: 'image' as const } : file;
}

/**
 * 消息带的附件 → 引擎请求里的 `attachments`；没有附件时不带这一项。一段历史交回引擎时是它的文字附件，
 * 条数和来源对话是我们自己记的，不往引擎送；文件是它的 `uploaded_file`。
 */
export function toEngineAttachments(attachments: readonly MessageAttachment[] | undefined) {
  if (attachments === undefined || attachments.length === 0) {
    return {};
  }
  return { attachments: attachments.map(toEngineAttachment) };
}

/**
 * 引擎消息上带的附件 → 我们认得的文件附件：引擎带 `role: image` 的当图片，别的文件当文件。PR、issue、review、
 * 文字这几种我们的契约里没有，不往外送。
 */
export function fromEngineAttachments(attachments: readonly unknown[]): UploadedFileAttachment[] {
  return attachments.flatMap((attachment) => {
    const parsed = engineUploadedFileSchema.safeParse(attachment);
    if (!parsed.success) {
      return [];
    }
    return [toUploadedFile(parsed.data, parsed.data.role === 'image' ? 'image' : 'file')];
  });
}

/** 引擎存下的文件 → 随消息带的附件；当图片还是当文件由调用方按类型定。 */
export function toUploadedFile(
  file: EngineUploadedFile,
  role: UploadedFileAttachment['role'],
): UploadedFileAttachment {
  const { id, fileName, mimeType, size, path } = file;
  return { kind: 'uploadedFile', role, id, name: fileName, mimeType, size, path };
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
