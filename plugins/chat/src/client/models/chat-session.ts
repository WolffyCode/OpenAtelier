import type { ChatItem, ChatSessionInfo, ConversationItem } from '@openatelier/sdk';
import { currentChoiceOf } from './chat-choice.ts';
import { isLocalMessage } from './chat-timeline.ts';
import type { ChatState } from './chat.ts';

/** 本地消息排在所有条目后面：给它一个比哪条都大的序号。 */
const LOCAL_SEQ = Number.MAX_SAFE_INTEGER;
const LOCAL_EPOCH = 'local';

/** 对话跑在哪个目录：建出来以后是对话的，草稿时是草稿选的那个目录的路径。 */
function cwdOf(state: ChatState): string | null {
  const { conversation, sources } = state;
  const agent = conversation?.agent ?? null;
  if (agent !== null) {
    return agent.cwd;
  }
  const workspaceId = conversation?.draft.workspaceId;
  return sources.workspaces.find((workspace) => workspace.id === workspaceId)?.path ?? null;
}

/** 渲染器和输入区控件看到的对话信息：用哪个 CLI 和模型、在哪个目录、是不是草稿。 */
export function sessionInfoOf(state: ChatState): ChatSessionInfo {
  const choice = currentChoiceOf(state.conversation);
  return {
    hostId: state.key.hostId,
    agentId: state.key.agentId,
    cli: choice?.provider ?? null,
    model: choice?.model ?? null,
    cwd: cwdOf(state),
    homePath: state.sources.homePath,
    isDraft: (state.conversation?.agent ?? null) === null,
  };
}

/**
 * 交给渲染器画的那一条。自己刚发、还没回声的消息还不是条目（没有位置），照条目的样子补上位置和提供方，
 * 让渲染器跟画回声的那条一样画它。
 */
export function chatItemOf(item: ConversationItem, provider: string): ChatItem {
  if (!isLocalMessage(item)) {
    return item;
  }
  return {
    id: item.id,
    kind: 'message.user',
    provider,
    turnId: null,
    at: item.at,
    position: { epoch: LOCAL_EPOCH, seqStart: LOCAL_SEQ, seqEnd: LOCAL_SEQ },
    data: { text: item.data.text, messageId: item.data.messageId },
  };
}

/** 这张卡里自己发过的消息，最新的在后：输入框空着按 ↑ 翻出来。 */
export function sentTextsOf(state: ChatState): string[] {
  const items = state.conversation?.window.items ?? [];
  return items.flatMap((item) => (item.kind === 'message.user' ? [item.data.text] : []));
}
