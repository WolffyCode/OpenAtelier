import { agentIdSchema } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import { toChatHistory, toEngineAttachments, toUploadedFile } from './attachments.ts';

const AGENT = agentIdSchema.parse('0b9f3a52-6c1e-4f43-9d0a-3f6c2a1b7e90');
const chatHistory = {
  kind: 'chatHistory' as const,
  title: 'Chat history',
  text: '<chat-history-summary>两轮</chat-history-summary>',
  itemCount: 4,
  sourceAgentId: AGENT,
};

const engineImage = {
  type: 'uploaded_file' as const,
  id: 'upload_1',
  fileName: 'shot.png',
  mimeType: 'image/png',
  size: 2048,
  path: '/data/oa/engine/uploads/upload_1/shot.png',
};
const uploadedImage = {
  kind: 'uploadedFile' as const,
  role: 'image' as const,
  id: 'upload_1',
  name: 'shot.png',
  mimeType: 'image/png',
  size: 2048,
  path: '/data/oa/engine/uploads/upload_1/shot.png',
};

describe('附件和引擎之间', () => {
  test('交给引擎的文件是它的 uploaded_file：图片带 role image，普通文件不带（引擎只把路径写给模型）', () => {
    const uploadedFile = { ...uploadedImage, role: 'file' as const, name: 'notes.md' };
    expect(toEngineAttachments([uploadedImage, uploadedFile])).toEqual({
      attachments: [
        { ...engineImage, role: 'image' },
        { ...engineImage, fileName: 'notes.md' },
      ],
    });
  });

  test('引擎存下的文件翻成附件：名字是它存的文件名', () => {
    expect(toUploadedFile(engineImage, 'image')).toEqual(uploadedImage);
    expect(toUploadedFile({ ...engineImage, role: 'image' }, 'file')).toEqual({
      ...uploadedImage,
      role: 'file',
    });
  });

  test('一段历史交给引擎时是它的文字附件；条数和来源对话是我们自己的，不往引擎送', () => {
    expect(toEngineAttachments([chatHistory])).toEqual({
      attachments: [
        {
          type: 'text',
          mimeType: 'text/plain',
          contextKind: 'chat_history',
          title: 'Chat history',
          text: '<chat-history-summary>两轮</chat-history-summary>',
        },
      ],
    });
  });

  test('没有附件时请求里不带这一项', () => {
    expect(toEngineAttachments(undefined)).toEqual({});
    expect(toEngineAttachments([])).toEqual({});
  });

  test('引擎取来的历史翻成一段 chatHistory，补上来源对话；引擎没给附件时没有', () => {
    const context = {
      attachment: {
        type: 'text' as const,
        mimeType: 'text/plain' as const,
        contextKind: 'chat_history',
        title: 'Chat history',
        text: '<chat-history-summary>两轮</chat-history-summary>',
      },
      itemCount: 4,
      boundaryMessageId: null,
      boundaryCursor: { epoch: 'ep', seq: 6 },
    };
    expect(toChatHistory(context, AGENT)).toEqual(chatHistory);
    expect(
      toChatHistory({ ...context, attachment: { ...context.attachment, title: undefined } }, AGENT),
    ).toEqual({
      ...chatHistory,
      title: null,
    });
    expect(toChatHistory({ ...context, attachment: null }, AGENT)).toBeUndefined();
  });
});
