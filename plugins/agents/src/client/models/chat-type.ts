/**
 * 对话卡的卡片类型 id。单独放一份是因为对话卡自己的几个模块（分叉要打开新对话）和对话树都要用它：
 * 放在 `chat.ts` 里会让它们和 `chat.ts` 互相引用。
 */
export const CHAT_TYPE = 'openatelier.agents/chat';
