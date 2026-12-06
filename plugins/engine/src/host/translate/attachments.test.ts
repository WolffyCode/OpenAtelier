import { agentIdSchema } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import { toChatHistory, toEngineAttachments } from './attachments.ts';

const AGENT = agentIdSchema.parse('0b9f3a52-6c1e-4f43-9d0a-3f6c2a1b7e90');
const chatHistory = {
  kind: 'chatHistory' as const,
  title: 'Chat history',
  text: '<chat-history-summary>两轮</chat-history-summary>',
  itemCount: 4,
  sourceAgentId: AGENT,
};

describe('附件和引擎之间', () => {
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
