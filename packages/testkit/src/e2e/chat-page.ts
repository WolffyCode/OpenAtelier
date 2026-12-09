// 页面上 agent对话框的几个定位和操作：agent对话框、对话内容显示两个插件的端到端都用（需求 0148）。按中文名字找，
// 只在中文页面里能用。agent对话框改了这里认的文字（「说说要做什么」「接着聊」「也可以直接说」「模型和强度」「允许一次」）、测试标识
// `chat-dock` 或组件 id，由它的负责人同步改这里
import type { ConversationKey } from '@openatelier/sdk';
import { expect, type Locator, type Page } from '@playwright/test';
import { createCard, WITHOUT_SCROLLING, type CardSize, type CreatedCard } from './page.ts';

const CHAT = 'openatelier.chat/chat';
const CHAT_SIZE: CardSize = { w: 14, h: 16 };

/** 在眼前开一张 agent对话框，打开 `conversation` 这个对话；不给 `size` 是 14 列 × 16 行（一屏高）。 */
export function openChat(
  page: Page,
  conversation: ConversationKey,
  size: CardSize = CHAT_SIZE,
): Promise<CreatedCard> {
  const { hostId, agentId } = conversation;
  return createCard(page, { kind: 'content', component: CHAT, params: { hostId, agentId } }, size);
}

/** 已有对话的输入框：平常的提示字是「接着聊」，有请求等你处理时是「也可以直接说…」。 */
export function chatInput(page: Page): Locator {
  return page.getByRole('textbox', { name: /接着聊|也可以直接说/u });
}

/** 新对话（还没发第一条）的输入框，提示字是「说说要做什么」。 */
export function draftInput(page: Page): Locator {
  return page.getByRole('textbox', { name: '说说要做什么' });
}

/** 输入框里那个四段按钮的一段。 */
export function modelSegment(page: Page, name: 'CLI' | '模型提供方' | '模型' | '强度'): Locator {
  return page.getByRole('group', { name: '模型和强度' }).getByTitle(name, { exact: true });
}

/** 不滚动地聚焦输入框：不给 `input` 是已有对话的（{@link chatInput}），新对话的传 {@link draftInput}。 */
export async function focusInput(page: Page, input: Locator = chatInput(page)): Promise<void> {
  await expect(input).toBeEditable();
  await input.evaluate((element) => {
    if (element instanceof HTMLElement) {
      element.focus({ preventScroll: true });
    }
  });
}

/** 在已有对话的输入框里打字，按 `key` 发出去。 */
export async function typeAndSend(page: Page, text: string, key = 'Enter'): Promise<void> {
  await focusInput(page);
  await page.keyboard.insertText(text);
  await page.keyboard.press(key);
}

/** 停在输入框正上方、要你处理的请求。 */
export function chatDock(page: Page): Locator {
  return page.getByTestId('chat-dock');
}

/** 点请求卡上的「允许一次」，等请求卡收起来。 */
export async function approveOnce(page: Page): Promise<void> {
  const dock = chatDock(page);
  await dock.getByRole('button', { name: '允许一次' }).click(WITHOUT_SCROLLING);
  await expect(dock).toHaveCount(0);
}
