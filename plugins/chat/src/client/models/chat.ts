import {
  defineModel,
  jsonValueSchema,
  providerChoiceSchema,
  revealCommandOf,
  workspaceIdSchema,
  z,
  type ActiveTurnBehavior,
  type ChatRenderScope,
  type CommandContext,
  type CommandImplementations,
  type CommandSpecs,
  type Context,
  type Conversation,
  type ConversationItem,
  type ConversationKey,
  type ConversationLease,
  type Cursor,
  type HostConnectionInfo,
  type PermissionResponse,
} from '@openatelier/sdk';
import { chatMessages } from '../../../i18n/chat-messages.ts';
import { applyChoice, CHAT_ACTION_COMMANDS, chatActionCommands } from './chat-actions.ts';
import {
  ATTACHMENT_COMMANDS,
  attachmentCommands,
  NO_IMAGES,
  type ImageLink,
  type UploadedImages,
} from './chat-attachments.ts';
import { completeChoice, defaultChoiceOf } from './chat-choice.ts';
import {
  chatOpeningOf,
  chatParamsSchema,
  savedConversationOf,
  savedConversationSchema,
  type ChatOpening,
  type ChatParams,
  type SavedConversation,
  isInputWantedOn,
} from './chat-opening.ts';
import { COPY_COMMANDS, copyCommands } from './chat-copy.ts';
import {
  FORK_COMMANDS,
  forkCommands,
  forkSourceOf,
  type ForkFailure,
  watchForkSource,
  type ForkSourceLink,
  type ForkSourceWatch,
} from './chat-fork.ts';
import {
  LOOKUP_COMMANDS,
  lookupCommands,
  NO_LOOKUPS,
  type ComposerLookups,
  type LookupLink,
} from './composer-lookups.ts';
import {
  NO_TIMELINES,
  SUBAGENT_COMMANDS,
  subagentWatches,
  type SubagentLink,
  type SubagentTimelines,
} from './subagent-watch.ts';
import { EMPTY_SOURCES, watchChatSources, type ChatSources } from './chat-sources.ts';
import { errorTextOf } from './error-text.ts';

/**
 * 存下来的：「自己怎么看」（展开了哪些条目、哪几组工具调用，收走了哪些干完的子 agent），以及卡自己记下的显示的是哪个
 * 对话（需求 0127、0136）。
 */
const persistedSchema = z.object({
  expandedKeys: z.array(z.string()),
  // 后加的两项：以前存下来的没有它们
  dismissedSubagentIds: z.array(z.string()).default([]),
  // 读的时候宽容：这一项写坏了只当没记（按 params 认），不连累整份存档读不出来。写存档时框架也用这份 schema 校验，
  // .catch 一样生效，写的那份对不对由类型保证（savedConversationOf 按类型拼）
  savedConversation: savedConversationSchema.nullable().catch(null),
});

type ChatPersisted = z.output<typeof persistedSchema>;

/** agent对话框的状态。对话数据都来自共享的 `ctx.conversations`，这里只是它此刻的样子。 */
export interface ChatState {
  readonly key: ConversationKey;
  /** 共享的对话数据；拿到之前为 `undefined`。 */
  readonly conversation: Conversation | undefined;
  /** 到这台 host 的连接；还没登记时为 `undefined`。 */
  readonly connection: HostConnectionInfo | undefined;
  readonly sources: ChatSources;
  readonly expandedKeys: readonly string[];
  /** 输入框上沿的子 agent 列表里收走了的（干完的）；时间线里照旧画。 */
  readonly dismissedSubagentIds: readonly string[];
  /** 上一次发送失败的原因，下一次发送或改草稿时清掉。 */
  readonly sendError: string | null;
  /** 这张卡里运行中插的话（按 messageId）：时间线上写「插话：这一轮里一起处理」。 */
  readonly steeredMessageIds: readonly string[];
  /** 刚打开一个新对话，还没把焦点放进输入框。 */
  readonly isInputWanted: boolean;
  /** 卡顶上的改名输入框开着没有。 */
  readonly isRenaming: boolean;
  /** 输入框里 `@`、`/` 查到的东西。 */
  readonly lookups: ComposerLookups;
  /** 草稿上带着那段历史时，原对话现在的标题；没带、还没查到时为 `null`。 */
  readonly forkSourceTitle: string | null;
  /** 正在分叉的那几处的边界（`null` 是到此刻为止）；不存下来。 */
  readonly forkingBoundaries: readonly (Cursor | null)[];
  /** 最近一次分叉没成的原因；没有过为 `null`。界面看到新的一次就写进「命令失败的原因」。 */
  readonly forkFailure: ForkFailure | null;
  /** 已经从 host 上读回来的图片（草稿上的附件、历史里自己发过的图）。 */
  readonly images: UploadedImages;
  /** 展开着的子 agent 各自的过程。 */
  readonly subagentTimelines: SubagentTimelines;
  /** 这张卡的渲染范围：出错停用的渲染器只在这张卡里算。 */
  readonly renderScope: ChatRenderScope;
  /** 这张卡记下的对话，存下来，重开时靠它认；打开的本来就是后台有的对话时为 `null`。 */
  readonly savedConversation: SavedConversation | null;
}

// 选择器按它记「给新对话选目录」上次停在哪，每台电脑分开记
const PICK_PLACE_MEMORY_KEY = 'openatelier.chat/pick-place';

const emptyOutput = z.object({});
const requestRef = { requestId: z.string().min(1) };

const CHAT_COMMANDS = {
  // 目标就是 agent对话框的 params；agent对话框一项提示都不认
  reveal: revealCommandOf(
    chatParamsSchema,
    '打开到这个对话时外壳调它：新对话要把焦点放进输入框，已有的对话打开就显示最新的',
  ),
  settleInputFocus: {
    input: z.object({}),
    output: emptyOutput,
    describe: '界面把焦点放进输入框以后调它：同一次打开只放一次，卡片滚走再回来不抢焦点',
    visibility: 'internal',
    risk: 'read',
  },
  setDraftText: {
    input: z.object({ text: z.string() }),
    output: emptyOutput,
    describe: '改输入框的文字；同一个对话开在几处共用这一份草稿',
    visibility: 'internal',
    risk: 'safe',
  },
  setDraftWorkspace: {
    input: z.object({ workspaceId: workspaceIdSchema.nullable() }),
    output: emptyOutput,
    describe: '草稿时换位置（放进哪个项目目录），null 是不放项目；对话建出来以后不能换',
    visibility: 'internal',
    risk: 'safe',
  },
  pickDraftWorkspace: {
    input: z.object({}),
    output: emptyOutput,
    describe: '草稿时经文件选择器选一个目录，打开它并把草稿放进去；取消时什么都不变',
    visibility: 'internal',
    risk: 'safe',
  },
  setChoice: {
    input: providerChoiceSchema,
    output: emptyOutput,
    describe:
      '换 CLI、模型、强度、模式：草稿时改草稿；对话里换 CLI 是暂存一次切换，随下一条消息提交',
    visibility: 'internal',
    risk: 'privileged',
  },
  cancelSwitch: {
    input: z.object({}),
    output: emptyOutput,
    describe: '取消暂存的换 CLI',
    visibility: 'internal',
    risk: 'safe',
  },
  send: {
    input: z.object({ whileRunning: z.enum(['steer', 'queue']) }),
    output: emptyOutput,
    describe:
      '把输入框里的发出去：草稿时建对话；运行中按 whileRunning 插话或排队；有待处理请求时先拒掉它们再插话',
    visibility: 'public',
    risk: 'privileged',
  },
  stop: {
    input: z.object({}),
    output: emptyOutput,
    describe: '停掉正在跑的这一轮；排队的消息挂起',
    visibility: 'public',
    risk: 'safe',
  },
  approve: {
    input: z.object({ ...requestRef, actionId: z.string().min(1).optional() }),
    output: emptyOutput,
    describe: '允许一个待处理请求；请求自带按钮时带上按下的那个。只在用户点了时调',
    visibility: 'internal',
    risk: 'privileged',
  },
  deny: {
    input: z.object({ ...requestRef, reason: z.string().optional() }),
    output: emptyOutput,
    describe: '拒绝一个待处理请求。只在用户点了时调',
    visibility: 'internal',
    risk: 'privileged',
  },
  answer: {
    input: z.object({ ...requestRef, input: z.record(z.string(), jsonValueSchema) }),
    output: emptyOutput,
    describe: '回答一个提问：按提问工具要的格式写进参数里交回去。只在用户点了时调',
    visibility: 'internal',
    risk: 'privileged',
  },
  loadOlder: {
    input: z.object({}),
    output: emptyOutput,
    describe: '往上翻一页',
    visibility: 'internal',
    risk: 'read',
  },
  setExpanded: {
    input: z.object({ key: z.string().min(1), isExpanded: z.boolean() }),
    output: emptyOutput,
    describe: '展开或收起一条条目、一组工具调用；只记在这张卡上',
    visibility: 'internal',
    // 只动「怎么看」：展开了哪些存进页签，只读窗口里改了不存也不吃亏
    risk: 'read',
  },
  archive: {
    input: z.object({}),
    output: emptyOutput,
    describe: '归档这个对话；正在跑时会打断它',
    visibility: 'public',
    risk: 'safe',
  },
  refreshProviders: {
    input: z.object({}),
    output: emptyOutput,
    describe: '重新取 CLI 列表：CLI 还在加载时界面隔一会儿调一次',
    visibility: 'internal',
    risk: 'read',
  },
  retryConnection: {
    input: z.object({}),
    output: emptyOutput,
    describe: '连不上后台时马上重连，不等退避',
    visibility: 'internal',
    risk: 'read',
  },
  ...CHAT_ACTION_COMMANDS,
  ...LOOKUP_COMMANDS,
  ...FORK_COMMANDS,
  ...ATTACHMENT_COMMANDS,
  ...SUBAGENT_COMMANDS,
  ...COPY_COMMANDS,
} as const satisfies CommandSpecs;

type ChatCommands = CommandImplementations<ChatState, typeof CHAT_COMMANDS>;

function withKey(keys: readonly string[], key: string, isIncluded: boolean): string[] {
  const others = keys.filter((each) => each !== key);
  return isIncluded ? [...others, key] : others;
}

type UserMessageItem = Extract<ConversationItem, { kind: 'message.user' }>;

function isUserMessage(item: ConversationItem): item is UserMessageItem {
  return item.kind === 'message.user';
}

/**
 * 草稿还没选 CLI 时，按「上次用的」补上：CLI 列表和对话列表都到了才补，补过就不再动。
 * 改的是共享的草稿，几处打开看到同一份。
 *
 * 位置不补：每个入口都已经说清这个草稿放不放项目（agent对话树顶上「新对话」、⇧⌘O、「对话」分区里新建的、新页签宫格里
 * 加的不放，项目行上新建的放进那个项目），`workspaceId` 是 `null` 就是「这次明确不放项目」，补上反而是替用户改主意。
 */
function fillDraftDefaults(ctx: Context, state: ChatState): void {
  const { conversation, sources } = state;
  if (conversation?.phase !== 'draft' || sources.providers === null) {
    return;
  }
  if (conversation.draft.choice !== null) {
    return;
  }
  const choice = defaultChoiceOf(sources.providers, sources.recentAgents);
  if (choice !== null) {
    ctx.conversations.setDraft(state.key, { choice });
  }
}

function respondCommands(ctx: Context): Pick<ChatCommands, 'approve' | 'deny' | 'answer'> {
  const respond = async (state: ChatState, requestId: string, response: PermissionResponse) => {
    await ctx.agents.call('respond', {
      hostId: state.key.hostId,
      agentId: state.key.agentId,
      requestId,
      response,
    });
    return {};
  };
  return {
    approve: ({ requestId, actionId }, { getState }) =>
      respond(getState(), requestId, {
        behavior: 'allow',
        ...(actionId === undefined ? {} : { selectedActionId: actionId }),
      }),
    deny: ({ requestId, reason }, { getState }) =>
      respond(getState(), requestId, {
        behavior: 'deny',
        ...(reason === undefined ? {} : { message: reason }),
      }),
    answer: ({ requestId, input }, { getState }) =>
      respond(getState(), requestId, { behavior: 'allow', updatedInput: input }),
  };
}

function draftCommands(
  ctx: Context,
): Pick<
  ChatCommands,
  'setDraftText' | 'setDraftWorkspace' | 'pickDraftWorkspace' | 'setChoice' | 'cancelSwitch'
> {
  return {
    setDraftText: ({ text }, { getState }) => {
      ctx.conversations.setDraft(getState().key, { text });
      return {};
    },
    setDraftWorkspace: ({ workspaceId }, { getState }) => {
      ctx.conversations.setDraft(getState().key, { workspaceId });
      return {};
    },
    pickDraftWorkspace: async (_input, { getState }) => {
      const { key } = getState();
      const { hostId } = key;
      // 草稿建在这台 host 上，换电脑要另开一个草稿，所以只在这台上选
      const picked = await ctx.filePicker.pick({
        hostId,
        lockHost: true,
        mode: 'directory',
        title: chatMessages.ref('pickPlaceTitle'),
        confirmLabel: chatMessages.ref('pickPlaceConfirm'),
        rememberKey: PICK_PLACE_MEMORY_KEY,
      });
      const path = picked?.paths[0];
      if (path === undefined) {
        return {};
      }
      const workspace = await ctx.workspaces.call('open', { hostId, path });
      ctx.conversations.setDraft(key, { workspaceId: workspace.id });
      return {};
    },
    setChoice: async (picked, { getState }) => {
      const state = getState();
      const choice = completeChoice(picked, state.sources.providers, state.sources.recentAgents);
      const agent = state.conversation?.agent ?? null;
      if (agent === null) {
        ctx.conversations.setDraft(state.key, { choice });
        return {};
      }
      const isSwitching =
        choice.provider !== agent.provider || state.conversation?.stagedSwitch !== null;
      if (isSwitching) {
        ctx.conversations.stageSwitch(state.key, choice);
      } else {
        await applyChoice(ctx, state, choice);
      }
      return {};
    },
    cancelSwitch: (_input, { getState }) => {
      ctx.conversations.stageSwitch(getState().key, null);
      return {};
    },
  };
}

// 照内部引擎：有挂着的请求时直接发消息 = 先拒掉它们，再把消息插进这一轮
function denyPending(ctx: Context, key: ConversationKey, conversation: Conversation | undefined) {
  const pending = conversation?.agent?.pendingPermissions ?? [];
  return Promise.all(
    pending.map((request) =>
      ctx.agents.call('respond', {
        hostId: key.hostId,
        agentId: key.agentId,
        requestId: request.id,
        response: { behavior: 'deny' },
      }),
    ),
  );
}

/** 运行中再发怎么办：有挂着的请求时插话；没在跑时直接开一轮；在跑时照用户选的插话或排队。 */
function behaviorOf(conversation: Conversation | undefined, whileRunning: ActiveTurnBehavior) {
  const agent = conversation?.agent;
  const hasPending = (agent?.pendingPermissions.length ?? 0) > 0;
  if (hasPending || agent?.status !== 'running') {
    return 'steer';
  }
  return whileRunning;
}

/** 刚插进这一轮的那条消息记下来，时间线上写「插话」。 */
function rememberSteer(state: ChatState): ChatState {
  const sent = state.conversation?.window.items.findLast(isUserMessage);
  const messageId = sent?.data.messageId ?? null;
  if (messageId === null) {
    return state;
  }
  return { ...state, steeredMessageIds: [...state.steeredMessageIds, messageId] };
}

function sendCommands(ctx: Context): Pick<ChatCommands, 'send' | 'stop'> {
  return {
    send: async ({ whileRunning }, { getState, setState }) => {
      const { key, conversation } = getState();
      const behavior = behaviorOf(conversation, whileRunning);
      const isSteering = behavior === 'steer' && conversation?.agent?.status === 'running';
      await denyPending(ctx, key, conversation);
      setState({ ...getState(), sendError: null });
      try {
        await ctx.conversations.send(key, { activeTurnBehavior: behavior });
      } catch (error) {
        setState({ ...getState(), sendError: errorTextOf(error) });
        return {};
      }
      if (isSteering) {
        setState(rememberSteer(getState()));
      }
      return {};
    },
    stop: async (_input, { getState }) => {
      const { key } = getState();
      await ctx.agents.call('cancel', { hostId: key.hostId, agentId: key.agentId });
      return {};
    },
  };
}

function viewCommands(
  ctx: Context,
  sources: { readonly refresh: () => void },
): Pick<
  ChatCommands,
  | 'reveal'
  | 'settleInputFocus'
  | 'loadOlder'
  | 'setExpanded'
  | 'archive'
  | 'retryConnection'
  | 'refreshProviders'
> {
  return {
    refreshProviders: () => {
      sources.refresh();
      return {};
    },
    reveal: (_input, { getState, setState }) => {
      const state = getState();
      setState({ ...state, isInputWanted: state.conversation?.phase === 'draft' });
    },
    settleInputFocus: (_input, { getState, setState }) => {
      setState({ ...getState(), isInputWanted: false });
      return {};
    },
    loadOlder: async (_input, { getState }) => {
      await ctx.conversations.loadOlder(getState().key);
      return {};
    },
    setExpanded: ({ key, isExpanded }, { getState, setState }) => {
      const state = getState();
      setState({ ...state, expandedKeys: withKey(state.expandedKeys, key, isExpanded) });
      return {};
    },
    archive: async (_input, { getState }) => {
      const { key } = getState();
      await ctx.agents.call('archive', { hostId: key.hostId, agentId: key.agentId });
      return {};
    },
    retryConnection: (_input, { getState }) => {
      const address = getState().connection?.address;
      if (address !== undefined) {
        ctx.hosts.retryNow(address);
      }
      return {};
    },
  };
}

/**
 * 看得见就清未读（照内部引擎）：卡可见、是当前页签时，对话要你看就告诉后台清掉；同一次提醒（按提醒的时间）只清一次。
 * 清不掉只记日志：下次提醒或者下次看得见时再清。
 */
function createAttentionClearer(ctx: Context, key: ConversationKey) {
  let isVisible = false;
  let clearedAt: string | null = null;
  const clearer = {
    read: (): ChatState | undefined => undefined,
    check: (state: ChatState) => {
      const agent = state.conversation?.agent;
      const isWanted = isVisible && agent?.requiresAttention === true;
      if (!isWanted || agent.attentionTimestamp === clearedAt) {
        return;
      }
      clearedAt = agent.attentionTimestamp;
      ctx.agents
        .call('clearAttention', { hostId: key.hostId, agentId: key.agentId })
        .catch((error: unknown) => ctx.logger('chat').warn('清未读失败', error));
    },
    setVisible: (isNowVisible: boolean) => {
      isVisible = isNowVisible;
      const state = clearer.read();
      if (state !== undefined) {
        clearer.check(state);
      }
    },
  };
  return clearer;
}

/**
 * 接上外部数据：共享的对话数据、连接、CLI 列表和目录，变了就写进状态；顺手补草稿的默认值、看得见时清未读。
 * 实例销毁时都放下。
 */
function startChat(
  ctx: Context,
  key: ConversationKey,
  links: {
    readonly sources: { refresh: () => void };
    readonly attention: ReturnType<typeof createAttentionClearer>;
    readonly lookups: LookupLink;
    readonly subagents: SubagentLink;
    readonly forkSource: ForkSourceWatch;
    readonly forkLink: ForkSourceLink;
    readonly imageLink: ImageLink;
  },
) {
  return ({ getState, setState, signal }: CommandContext<ChatState>): void => {
    const { sources, attention, lookups, subagents, forkSource, forkLink, imageLink } = links;
    const refresh = (patch: Partial<ChatState>) => {
      const merged = { ...getState(), ...patch };
      const { savedConversation, conversation } = merged;
      const next = {
        ...merged,
        savedConversation: savedConversationOf(savedConversation, key, conversation),
      };
      setState(next);
      fillDraftDefaults(ctx, next);
      attention.check(next);
      forkSource.follow(key.hostId, forkSourceOf(next.conversation?.draft.attachments ?? []));
    };
    attention.read = getState;
    const stopConversation = ctx.conversations.subscribe(key, () =>
      refresh({ conversation: ctx.conversations.get(key) }),
    );
    const stopHosts = ctx.hosts.subscribe(() => refresh({ connection: ctx.hosts.get(key.hostId) }));
    const watched = watchChatSources(ctx, key, (next) => refresh({ sources: next }));
    sources.refresh = () => watched.refreshProviders();
    lookups.show = (change) => setState({ ...getState(), lookups: change(getState().lookups) });
    forkLink.show = (title) => setState({ ...getState(), forkSourceTitle: title });
    imageLink.show = (change) => setState({ ...getState(), images: change(getState().images) });
    subagents.show = (change) =>
      setState({ ...getState(), subagentTimelines: change(getState().subagentTimelines) });
    signal.onCancel(() => {
      lookups.show = () => undefined;
      forkSource.stop();
      forkLink.show = () => undefined;
      imageLink.show = () => undefined;
      subagents.show = () => undefined;
      stopConversation();
      stopHosts();
      watched.stop();
    });
  };
}

/** 存下来的那份：自己怎么看的那几样，和卡自己记下的对话。 */
function persistedOf(state: ChatState): ChatPersisted {
  return {
    expandedKeys: [...state.expandedKeys],
    dismissedSubagentIds: [...state.dismissedSubagentIds],
    savedConversation: state.savedConversation,
  };
}

/**
 * 卡刚建出来时的状态：对话和连接取共享数据现在的样子，自己怎么看的那几样从存下来的那份来。宫格里刚加出来、开了新草稿
 * 的卡一开始就要焦点，跟从 agent对话树开新对话时外壳调 `reveal` 一样；刷新恢复的（有存下来的那份）不要，免得抢焦点。
 */
function initialChatState(
  ctx: Context,
  opened: { readonly key: ConversationKey; readonly opening: ChatOpening },
  view: {
    readonly persisted: ChatPersisted | undefined;
    readonly renderScope: ChatRenderScope;
  },
): ChatState {
  const { key, opening } = opened;
  const { persisted } = view;
  const conversation = ctx.conversations.get(key);
  const recorded = opening.kind === 'conversation' ? opening.saved : null;
  return {
    key,
    conversation,
    connection: ctx.hosts.get(key.hostId),
    sources: EMPTY_SOURCES,
    expandedKeys: persisted?.expandedKeys ?? [],
    dismissedSubagentIds: persisted?.dismissedSubagentIds ?? [],
    sendError: null,
    steeredMessageIds: [],
    isInputWanted: isInputWantedOn(opening, persisted !== undefined),
    isRenaming: false,
    lookups: NO_LOOKUPS,
    forkSourceTitle: null,
    forkingBoundaries: [],
    forkFailure: null,
    images: NO_IMAGES,
    subagentTimelines: NO_TIMELINES,
    renderScope: view.renderScope,
    savedConversation: savedConversationOf(recorded, key, conversation),
  };
}

/** 按打开方式拿这张卡的摘要引用：开新草稿时 `createDraft` 交回的那份就是，卡关掉时放手，没发的草稿跟着没了。 */
function summaryLeaseOf(ctx: Context, opening: ChatOpening): ConversationLease {
  if (opening.kind === 'draft') {
    return ctx.conversations.createDraft({
      hostId: opening.hostId,
      workspaceId: opening.workspaceId,
    });
  }
  return ctx.conversations.acquire(opening.key, { isFull: false });
}

/**
 * agent对话框：新对话和已有对话是同一张卡。建好时拿一份摘要引用（页签标题、状态点看不见时也跟着变），看得见时换成
 * 要全文的引用。对话数据、草稿都在共享的 `ctx.conversations` 里，这里只记「自己怎么看」和它显示的是哪个对话
 * （需求 0127、0136）。
 */
export const chatModel = defineModel({
  type: 'openatelier.chat/chat',
  params: chatParamsSchema,
  persisted: persistedSchema,
  persistedVersion: 1,
  commands: CHAT_COMMANDS,
  identity: (state: ChatState) => state.key,
  create(ctx: Context, params: ChatParams, persisted: ChatPersisted | undefined) {
    const saved = persisted?.savedConversation ?? null;
    const opening = chatOpeningOf(params, saved, ctx.hosts.local()?.hostId ?? null);
    const summaryLease = summaryLeaseOf(ctx, opening);
    const { key } = summaryLease;
    let fullLease: ConversationLease | null = null;
    const renderScope = ctx.chatRenderers.createScope();
    // start 里接上外部数据以后才有真的；在那之前调到的什么都不做
    const sources = { refresh: () => undefined as void };
    const attention = createAttentionClearer(ctx, key);
    const lookups: LookupLink = { show: () => undefined };
    const subagentLink: SubagentLink = { show: () => undefined };
    const watches = subagentWatches(ctx, subagentLink);
    const forkLink: ForkSourceLink = { show: () => undefined };
    const imageLink: ImageLink = { show: () => undefined };
    const forkSource = watchForkSource(ctx.conversations, forkLink);
    const initial = initialChatState(ctx, { key, opening }, { persisted, renderScope });
    return {
      state: initial,
      snapshot: persistedOf,
      commands: {
        ...draftCommands(ctx),
        ...sendCommands(ctx),
        ...respondCommands(ctx),
        ...viewCommands(ctx, sources),
        ...chatActionCommands(ctx),
        ...lookupCommands(ctx, lookups),
        ...forkCommands(ctx),
        ...attachmentCommands(ctx, imageLink),
        ...watches.commands,
        ...copyCommands(ctx),
      },
      start: startChat(ctx, key, {
        sources,
        attention,
        lookups,
        subagents: subagentLink,
        forkSource,
        forkLink,
        imageLink,
      }),
      activate: () => {
        fullLease ??= ctx.conversations.acquire(key, { isFull: true });
        attention.setVisible(true);
      },
      deactivate: () => {
        fullLease?.release();
        fullLease = null;
        attention.setVisible(false);
      },
      dispose: () => {
        forkSource.stop();
        watches.releaseAll();
        fullLease?.release();
        summaryLease.release();
        renderScope.dispose();
      },
    };
  },
});
