import {
  rewindModeSchema,
  z,
  type Agent,
  type CommandImplementations,
  type CommandSpecs,
  type Context,
  type ConversationKey,
  type ProviderChoice,
} from '@openatelier/sdk';
import type { ChatState } from './chat.ts';
import { restoredTextOf } from './rewind.ts';

const emptyOutput = z.object({});
const queuedRef = z.object({ messageId: z.string().min(1) });

/** agent对话框上直接改这个对话的命令：改名、恢复、重新加载、排队消息、撤回、停后台任务、对话里改模型强度模式。 */
export const CHAT_ACTION_COMMANDS = {
  startRename: {
    input: z.object({}),
    output: emptyOutput,
    describe: '卡顶上出一个改名的输入框',
    visibility: 'public',
    risk: 'safe',
  },
  cancelRename: {
    input: z.object({}),
    output: emptyOutput,
    describe: '收起改名的输入框，不改',
    visibility: 'internal',
    // 改名流程里取消那一步：进改名框的 startRename 不是 read，只读窗口里到不了这里
    risk: 'read',
  },
  rename: {
    input: z.object({ title: z.string() }),
    output: emptyOutput,
    describe: '改这个对话的标题（去掉首尾空白，空的不改），所有树跟着变',
    visibility: 'public',
    risk: 'safe',
  },
  unarchive: {
    input: z.object({}),
    output: emptyOutput,
    describe: '恢复归档的对话',
    visibility: 'public',
    risk: 'safe',
  },
  reload: {
    input: z.object({}),
    output: emptyOutput,
    describe: '从记录重新载入对话；正在跑的这一轮会被打断',
    visibility: 'public',
    risk: 'safe',
  },
  editQueued: {
    input: queuedRef,
    output: emptyOutput,
    describe: '撤回一条排队的消息，文字放回输入框（接在已有的字后面）',
    visibility: 'internal',
    risk: 'safe',
  },
  promoteQueued: {
    input: queuedRef,
    output: emptyOutput,
    describe: '现在就发出这一条和排在它前面的；运行中插进这一轮',
    visibility: 'internal',
    risk: 'privileged',
  },
  cancelQueued: {
    input: queuedRef,
    output: emptyOutput,
    describe: '撤回一条排队的消息，不要了',
    visibility: 'internal',
    risk: 'safe',
  },
  rewind: {
    input: z.object({ messageId: z.string().min(1), mode: rewindModeSchema }),
    output: emptyOutput,
    describe: '撤回到自己发的一条消息之前；撤了对话、输入框又空着时，把那条的字放回输入框',
    visibility: 'public',
    risk: 'destructive',
  },
  stopBackgroundWork: {
    input: z.object({ itemId: z.string().min(1) }),
    output: emptyOutput,
    describe: '停掉这个对话的一件后台任务',
    visibility: 'public',
    risk: 'destructive',
  },
} as const satisfies CommandSpecs;

type ActionCommands = CommandImplementations<ChatState, typeof CHAT_ACTION_COMMANDS>;

const TEXT_SEPARATOR = '\n';

function agentRef(key: ConversationKey) {
  return { hostId: key.hostId, agentId: key.agentId };
}

function joinDraft(current: string, restored: string): string {
  return current.trim().length === 0 ? restored : `${current}${TEXT_SEPARATOR}${restored}`;
}

function renameCommands(
  ctx: Context,
): Pick<ActionCommands, 'startRename' | 'cancelRename' | 'rename'> {
  return {
    startRename: (_input, { getState, setState }) => {
      setState({ ...getState(), isRenaming: true });
      return {};
    },
    cancelRename: (_input, { getState, setState }) => {
      setState({ ...getState(), isRenaming: false });
      return {};
    },
    rename: async ({ title }, { getState, setState }) => {
      const trimmed = title.trim();
      setState({ ...getState(), isRenaming: false });
      if (trimmed.length > 0) {
        await ctx.agents.call('rename', { ...agentRef(getState().key), title: trimmed });
      }
      return {};
    },
  };
}

function queueCommands(
  ctx: Context,
): Pick<ActionCommands, 'editQueued' | 'promoteQueued' | 'cancelQueued'> {
  return {
    editQueued: async ({ messageId }, { getState }) => {
      const { key, conversation } = getState();
      const { item } = await ctx.agents.call('withdrawQueued', { ...agentRef(key), messageId });
      const current = conversation?.draft.text ?? '';
      // 随它排着的附件也放回草稿，接在草稿上已经有的后面
      const kept = conversation?.draft.attachments ?? [];
      ctx.conversations.setDraft(key, {
        text: joinDraft(current, item.text),
        attachments: [...kept, ...(item.attachments ?? [])],
      });
      return {};
    },
    promoteQueued: async ({ messageId }, { getState }) => {
      const ref = agentRef(getState().key);
      await ctx.agents.call('promoteQueued', { ...ref, messageId, activeTurnBehavior: 'steer' });
      return {};
    },
    cancelQueued: async ({ messageId }, { getState }) => {
      await ctx.agents.call('withdrawQueued', { ...agentRef(getState().key), messageId });
      return {};
    },
  };
}

function sentTextOf(state: ChatState, messageId: string): string {
  const message = state.conversation?.window.items.find(
    (item) => item.kind === 'message.user' && item.data.messageId === messageId,
  );
  return message?.kind === 'message.user' ? message.data.text : '';
}

/** agent对话框上直接改这个对话的命令的实现，见 {@link CHAT_ACTION_COMMANDS}。 */
export function chatActionCommands(ctx: Context): ActionCommands {
  return {
    ...renameCommands(ctx),
    ...queueCommands(ctx),
    rewind: async ({ messageId, mode }, { getState }) => {
      const { key } = getState();
      // 撤完那条就不在窗口里了，字要先拿到手；草稿看撤完那一刻的，中间可能又打了字
      const messageText = sentTextOf(getState(), messageId);
      await ctx.conversations.rewind(key, { messageId, mode });
      const draftText = getState().conversation?.draft.text ?? '';
      const restored = restoredTextOf(mode, messageText, draftText);
      if (restored !== null) {
        ctx.conversations.setDraft(key, { text: restored });
      }
      return {};
    },
    stopBackgroundWork: async ({ itemId }, { getState }) => {
      await ctx.conversations.stopBackgroundWork(getState().key, itemId);
      return {};
    },
    unarchive: async (_input, { getState }) => {
      await ctx.agents.call('unarchive', agentRef(getState().key));
      return {};
    },
    reload: async (_input, { getState }) => {
      await ctx.agents.call('reload', agentRef(getState().key));
      return {};
    },
  };
}

type ConfigChanges = { model?: string | null; thinkingOptionId?: string | null; modeId?: string };

// 只留跟对话现在不一样的那几项；没给的、一样的都不交
function changedConfig(agent: Agent, choice: ProviderChoice): ConfigChanges {
  const changes: ConfigChanges = {};
  if (choice.model !== undefined && choice.model !== agent.model) {
    changes.model = choice.model;
  }
  if (choice.thinkingOptionId !== undefined && choice.thinkingOptionId !== agent.thinkingOptionId) {
    changes.thinkingOptionId = choice.thinkingOptionId;
  }
  if (typeof choice.modeId === 'string' && choice.modeId !== agent.currentModeId) {
    changes.modeId = choice.modeId;
  }
  return changes;
}

/**
 * 对话里改模型、强度、模式：只交改了的那几项，带上对话现在的 CLI；对话在别处换了 CLI 时后台拒掉。
 * 什么都没改时不调后台。
 */
export async function applyChoice(
  ctx: Context,
  state: ChatState,
  choice: ProviderChoice,
): Promise<void> {
  const agent = state.conversation?.agent;
  if (agent === null || agent === undefined) {
    return;
  }
  const changes = changedConfig(agent, choice);
  if (Object.keys(changes).length === 0) {
    return;
  }
  await ctx.agents.call('applyConfig', {
    ...agentRef(state.key),
    expectedProvider: agent.provider,
    ...changes,
  });
}
