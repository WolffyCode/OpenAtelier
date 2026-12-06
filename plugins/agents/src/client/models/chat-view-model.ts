import type {
  Agent,
  PermissionRequest,
  ProviderChoice,
  ProviderInfo,
  QueueState,
  WorkspaceId,
} from '@openatelier/sdk';
import { chatBannerOf, type ChatBanner } from './chat-banner.ts';
import { currentChoiceOf } from './chat-choice.ts';
import type { ChatState } from './chat.ts';

/** 对话卡整体的样子：顶上那一条、归档、草稿空着、要你处理的请求。 */
export interface ChatFrame {
  readonly agent: Agent | null;
  readonly banner: ChatBanner;
  readonly isRunning: boolean;
  readonly isArchived: boolean;
  /** 草稿还没发过：中间一句「要做点什么？」，没有时间线。 */
  readonly isEmptyDraft: boolean;
  readonly pending: readonly PermissionRequest[];
  /** 能看不能发：只读的页面、连接或服务有问题、对话不在了。 */
  readonly isInputDisabled: boolean;
  /** 时间线变暗、点不动：连不上后台、对话服务没起好。对话不在了时不变暗，看得清最后的样子。 */
  readonly isTimelineDimmed: boolean;
}

const NAME_SEPARATOR = ' · ';
const NO_PENDING: readonly PermissionRequest[] = [];

function hasItems(state: ChatState): boolean {
  return (state.conversation?.window.items.length ?? 0) > 0;
}

/** 对话卡整体的样子，见 {@link ChatFrame}。 */
export function chatFrameOf(state: ChatState, isReadOnly: boolean): ChatFrame {
  const conversation = state.conversation;
  const agent = conversation?.agent ?? null;
  const banner = chatBannerOf(state.connection, conversation);
  return {
    agent,
    banner,
    isRunning: agent?.status === 'running',
    isArchived: typeof agent?.archivedAt === 'string',
    isEmptyDraft: agent === null && !hasItems(state),
    pending: agent === null ? NO_PENDING : agent.pendingPermissions,
    isInputDisabled: isReadOnly || banner !== null,
    isTimelineDimmed: banner !== null && banner.kind !== 'missing',
  };
}

/** 输入区要的那几样对话数据：草稿的文字和位置、排队、暂存的切换、现在的选择。 */
export interface ComposerData {
  readonly draftText: string;
  readonly workspaceId: WorkspaceId | null;
  readonly queue: QueueState | null;
  readonly stagedSwitch: ProviderChoice | null;
  readonly choice: ProviderChoice | null;
}

const EMPTY_COMPOSER: ComposerData = {
  draftText: '',
  workspaceId: null,
  queue: null,
  stagedSwitch: null,
  choice: null,
};

/** 输入区要的对话数据，见 {@link ComposerData}；对话还没拿到时都是空的。 */
export function composerDataOf(state: ChatState): ComposerData {
  const { conversation } = state;
  if (conversation === undefined) {
    return EMPTY_COMPOSER;
  }
  return {
    draftText: conversation.draft.text,
    workspaceId: conversation.draft.workspaceId,
    queue: conversation.queue,
    stagedSwitch: conversation.stagedSwitch,
    choice: currentChoiceOf(conversation),
  };
}

/** 一次选择写成「Codex · GPT」：有名字用名字，没有就用 id。 */
export function choiceLabelOf(
  choice: ProviderChoice,
  providers: readonly ProviderInfo[] | null,
): string {
  const provider = providers?.find((each) => each.id === choice.provider);
  const model = provider?.models.find((each) => each.id === choice.model);
  const modelName = model?.label ?? choice.model;
  const parts = [provider?.label ?? choice.provider];
  if (typeof modelName === 'string') {
    parts.push(modelName);
  }
  return parts.join(NAME_SEPARATOR);
}
