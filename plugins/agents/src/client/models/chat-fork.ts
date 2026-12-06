import {
  cursorSchema,
  z,
  type AgentId,
  type CommandImplementations,
  type CommandSpecs,
  type Context,
  type ConversationKey,
  type ConversationLease,
  type HostId,
  type MessageAttachment,
  type SharedConversations,
} from '@openatelier/sdk';
import type { ChatState } from './chat.ts';
import { CHAT_TYPE } from './chat-type.ts';

/** 草稿上带着的那段历史：从哪个对话来、带了几条。 */
export interface ForkSource {
  readonly agentId: AgentId;
  readonly itemCount: number;
}

/** 分叉：从一轮的尾巴开一个带着这段历史的新对话，或者把草稿上那段历史去掉。 */
export const FORK_COMMANDS = {
  fork: {
    input: z.object({ boundary: cursorSchema.nullable(), isNewCard: z.boolean() }),
    output: z.object({}),
    describe:
      '从这一轮分叉：取到这一条为止的历史，开一个带着它的新对话；不给边界就是到此刻为止，包括正在说的半句',
    visibility: 'public',
    risk: 'safe',
  },
  dropForkHistory: {
    input: z.object({}),
    output: z.object({}),
    describe: '把草稿上带着的那段历史去掉，照常发',
    visibility: 'internal',
    risk: 'safe',
  },
} as const satisfies CommandSpecs;

type ForkCommands = CommandImplementations<ChatState, typeof FORK_COMMANDS>;

/** 草稿上带着的那段历史；没带为 `null`。 */
export function forkSourceOf(attachments: readonly MessageAttachment[]): ForkSource | null {
  const history = attachments.find((each) => each.kind === 'chatHistory');
  if (history === undefined) {
    return null;
  }
  return { agentId: history.sourceAgentId, itemCount: history.itemCount };
}

/** 分叉命令的实现，见 {@link FORK_COMMANDS}。 */
export function forkCommands(ctx: Context): ForkCommands {
  return {
    fork: async ({ boundary, isNewCard }, { getState }) => {
      const draft = await ctx.conversations.fork(getState().key, boundary ?? undefined);
      try {
        // 打开回来时新卡的模型已经接住了这份草稿，这时才能放手
        const { hostId, agentId } = draft.key;
        await ctx.open.request({
          kind: CHAT_TYPE,
          target: { hostId, agentId },
          placement: isNewCard ? 'new-card' : undefined,
        });
      } finally {
        draft.release();
      }
      return {};
    },
    dropForkHistory: (_input, { getState }) => {
      const { key, conversation } = getState();
      // 草稿上还可能有挑好的图片和文件，只去掉那一段历史
      const attachments = (conversation?.draft.attachments ?? []).filter(
        (each) => each.kind !== 'chatHistory',
      );
      ctx.conversations.setDraft(key, { attachments });
      return {};
    },
  };
}

/** 把查到的标题写进状态；实例 `start` 以前、销毁以后什么都不做。 */
export interface ForkSourceLink {
  show: (title: string | null) => void;
}

/** 跟着草稿上那段历史走的一份订阅：原对话换了、去掉了就放手。 */
export interface ForkSourceWatch {
  readonly follow: (hostId: HostId, source: ForkSource | null) => void;
  readonly stop: () => void;
}

/**
 * 盯着草稿上那段历史是从哪个对话来的，把那个对话现在的标题写出来。只要摘要，不要全文；
 * 原对话还没查到、已经不在了时是 `null`，界面上就只写带了几条。
 */
export function watchForkSource(
  conversations: SharedConversations,
  link: ForkSourceLink,
): ForkSourceWatch {
  let watching: { agentId: AgentId; lease: ConversationLease; stop: () => void } | null = null;
  const forget = () => {
    if (watching === null) {
      return;
    }
    watching.stop();
    watching.lease.release();
    watching = null;
    link.show(null);
  };
  const watch = (key: ConversationKey) => {
    const publish = () => link.show(conversations.get(key)?.agent?.title ?? null);
    const lease = conversations.acquire(key, { isFull: false });
    watching = { agentId: key.agentId, lease, stop: conversations.subscribe(key, publish) };
    publish();
  };
  return {
    follow: (hostId, source) => {
      if (source === null) {
        forget();
        return;
      }
      if (watching?.agentId === source.agentId) {
        return;
      }
      forget();
      watch({ hostId, agentId: source.agentId });
    },
    stop: forget,
  };
}
