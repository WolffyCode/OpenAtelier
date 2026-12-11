import type {
  Agent,
  PermissionRequest,
  ProviderChoice,
  ProviderInfo,
  QueueState,
  Subagent,
  Workspace,
  WorkspaceId,
} from '@openatelier/sdk';
import { chatBannerOf, type ChatBanner } from './chat-banner.ts';
import { currentChoiceOf } from './chat-choice.ts';
import { forkSourceOf } from './chat-fork.ts';
import { sessionInfoOf } from './chat-session.ts';
import type { ChatState } from './chat.ts';
import { visibleSubagentsOf } from './subagents.ts';

/** agent对话框整体的样子：顶上那一条、归档、草稿空着、要你处理的请求。 */
export interface ChatFrame {
  readonly agent: Agent | null;
  readonly banner: ChatBanner;
  readonly isRunning: boolean;
  readonly isArchived: boolean;
  /** 草稿还没发过：中间一句「要做点什么？」，没有时间线。 */
  readonly isEmptyDraft: boolean;
  /** 对话在后台不在了：没有输入区，没有时间线时中间写为什么、怎么办（需求 0136）。 */
  readonly isMissing: boolean;
  readonly pending: readonly PermissionRequest[];
  /** 能看不能发：只读的页面、连接或服务有问题、对话不在了。 */
  readonly isInputDisabled: boolean;
  /** 时间线变暗、点不动：连不上后台、对话服务没起好。对话不在了时不变暗，看得清最后的样子。 */
  readonly isTimelineDimmed: boolean;
}

const NAME_SEPARATOR = ' · ';
const NO_PENDING: readonly PermissionRequest[] = [];

/** 时间线上有没有条目：没有时中间不是时间线，是空对话的标题或者不在了的说明。 */
export function hasTimelineItems(state: ChatState): boolean {
  return (state.conversation?.window.items.length ?? 0) > 0;
}

/** 空草稿：还没有对话本身、时间线上没有条目，也不是不在了（不在了是另一种样子，需求 0136）。 */
function isEmptyDraftOf(state: ChatState): boolean {
  const conversation = state.conversation;
  const hasAgent = (conversation?.agent ?? null) !== null;
  return !hasAgent && !hasTimelineItems(state) && conversation?.phase !== 'missing';
}

/** agent对话框整体的样子，见 {@link ChatFrame}。 */
export function chatFrameOf(state: ChatState, isReadOnly: boolean): ChatFrame {
  const conversation = state.conversation;
  const agent = conversation?.agent ?? null;
  const banner = chatBannerOf(state.connection, conversation);
  return {
    agent,
    banner,
    isRunning: agent?.status === 'running',
    isArchived: typeof agent?.archivedAt === 'string',
    isEmptyDraft: isEmptyDraftOf(state),
    isMissing: conversation?.phase === 'missing',
    pending: agent === null ? NO_PENDING : agent.pendingPermissions,
    isInputDisabled: isReadOnly || banner !== null,
    isTimelineDimmed: banner !== null && banner.kind !== 'missing',
  };
}

/** 分叉来的草稿，输入框上方那一条：带了原对话的几条记录，原对话现在叫什么（查不到为 `null`）。 */
export interface ForkNotice {
  readonly itemCount: number;
  readonly title: string | null;
}

/** 草稿上带着那段历史时输入框上方写什么；没带为 `null`。 */
export function forkNoticeOf(state: ChatState): ForkNotice | null {
  const source = forkSourceOf(state.conversation?.draft.attachments ?? []);
  if (source === null) {
    return null;
  }
  return { itemCount: source.itemCount, title: state.forkSourceTitle };
}

/** 输入区要的那几样对话数据：草稿的文字、排队、暂存的切换、现在的选择、上沿列的子 agent。 */
export interface ComposerData {
  readonly draftText: string;
  readonly queue: QueueState | null;
  readonly stagedSwitch: ProviderChoice | null;
  readonly choice: ProviderChoice | null;
  /** 这个对话的子 agent，收走了的不算。 */
  readonly subagents: readonly Subagent[];
}

const EMPTY_COMPOSER: ComposerData = {
  draftText: '',
  queue: null,
  stagedSwitch: null,
  choice: null,
  subagents: [],
};

/** 输入区要的对话数据，见 {@link ComposerData}；对话还没拿到时都是空的。 */
export function composerDataOf(state: ChatState): ComposerData {
  const { conversation } = state;
  if (conversation === undefined) {
    return EMPTY_COMPOSER;
  }
  return {
    draftText: conversation.draft.text,
    queue: conversation.queue,
    stagedSwitch: conversation.stagedSwitch,
    choice: currentChoiceOf(conversation),
    subagents: visibleSubagentsOf(conversation.subagents, state.dismissedSubagentIds),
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

/** 对话在哪：哪台电脑、哪个目录。 */
export interface ChatPlace {
  /** 电脑的名字；就是当前这台时为 `null`，界面写「本机」。 */
  readonly hostName: string | null;
  readonly isHostOnline: boolean;
  readonly workspaces: readonly Workspace[];
  /** 草稿放进哪个目录；`null` 是不放项目。 */
  readonly workspaceId: WorkspaceId | null;
  /** 对话跑在哪个目录里；草稿没放项目时为 `null`。 */
  readonly cwd: string | null;
  readonly homePath: string | null;
}

const ONLINE = 'online';

/** 对话在哪，见 {@link ChatPlace}。 */
export function chatPlaceOf(state: ChatState): ChatPlace {
  const { connection, sources, conversation } = state;
  return {
    hostName: connection?.isLocal === false ? connection.address : null,
    isHostOnline: connection?.state === ONLINE,
    workspaces: sources.workspaces,
    workspaceId: conversation?.draft.workspaceId ?? null,
    cwd: sessionInfoOf(state).cwd,
    homePath: sources.homePath,
  };
}
