import {
  AGENT_SCENE,
  cursorSchema,
  z,
  type AgentId,
  type CommandImplementations,
  type CommandSpecs,
  type Context,
  type ConversationKey,
  type ConversationLease,
  type Cursor,
  type HostId,
  type MessageAttachment,
  type SharedConversations,
} from '@openatelier/sdk';
import type { ChatState } from './chat.ts';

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

function isSameBoundary(left: Cursor | null, right: Cursor | null): boolean {
  if (left === null || right === null) {
    return left === right;
  }
  return left.epoch === right.epoch && left.seq === right.seq;
}

/** 分到这一处（`null` 是到此刻为止）的分叉是不是正在进行：那一处的分叉按钮灰着、图标转着。 */
export function isForkingAt(forking: readonly (Cursor | null)[], boundary: Cursor | null): boolean {
  return forking.some((each) => isSameBoundary(each, boundary));
}

async function forkAndOpen(
  ctx: Context,
  key: ConversationKey,
  request: { readonly boundary: Cursor | null; readonly isNewCard: boolean },
): Promise<void> {
  const draft = await ctx.conversations.fork(key, request.boundary ?? undefined);
  try {
    // 打开回来时新卡的模型已经接住了这份草稿，这时才能放手
    const { hostId, agentId } = draft.key;
    await ctx.open.request({
      kind: AGENT_SCENE,
      target: { hostId, agentId },
      placement: request.isNewCard ? 'new-card' : undefined,
    });
  } finally {
    draft.release();
  }
}

/** 分叉命令的实现，见 {@link FORK_COMMANDS}。 */
export function forkCommands(ctx: Context): ForkCommands {
  return {
    // 分着的时候那一处记在状态里，界面据此灰掉那个按钮；分完了（成没成）都去掉
    fork: async ({ boundary, isNewCard }, { getState, setState }) => {
      const before = getState();
      setState({ ...before, forkingBoundaries: [...before.forkingBoundaries, boundary] });
      try {
        await forkAndOpen(ctx, before.key, { boundary, isNewCard });
      } finally {
        const after = getState();
        const forkingBoundaries = after.forkingBoundaries.filter(
          (each) => !isSameBoundary(each, boundary),
        );
        setState({ ...after, forkingBoundaries });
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
