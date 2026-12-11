import {
  agentIdSchema,
  hostIdSchema,
  workspaceIdSchema,
  z,
  type Conversation,
  type ConversationKey,
  type HostId,
  type WorkspaceId,
} from '@openatelier/sdk';

/**
 * agent对话框的 params，也是打开对话的场景的目标：两项都给是那个对话（从 agent对话树、分叉打开）；都不给是从新页签宫格里
 * 加的，开一个新对话（需求 0127）。只给一项是写错了，不收。
 */
export const chatParamsSchema = z
  .object({ hostId: hostIdSchema.optional(), agentId: agentIdSchema.optional() })
  .refine((params) => (params.hostId === undefined) === (params.agentId === undefined), {
    message: 'hostId、agentId 要么都给，要么都不给',
  });

/** 见 {@link chatParamsSchema}。 */
export type ChatParams = z.output<typeof chatParamsSchema>;

/**
 * 这张卡自己记下的对话，存进页签自己的那份（需求 0127、0136）：页签的 params 建好以后改不了，宫格里加的还是 `{}`，
 * 草稿又只在内存里，刷新以后旧的 id 后台不认得，所以卡要自己记。显示的是草稿时记开在哪台 host、选了哪个目录
 * （`agentId` 为 `null`），建出来以后记上是哪个对话；打开的本来就是后台有的对话时不记。
 */
export const savedConversationSchema = z.object({
  hostId: hostIdSchema,
  agentId: agentIdSchema.nullable(),
  workspaceId: workspaceIdSchema.nullable().default(null),
});

/** 见 {@link savedConversationSchema}。 */
export type SavedConversation = z.output<typeof savedConversationSchema>;

/**
 * 这张卡建起来时显示哪个对话：打开一个对话（`saved` 是卡上次记下的，没记为 `null`），或者在一台 host 的一个目录上
 * 开一份新草稿。
 */
export type ChatOpening =
  | {
      readonly kind: 'conversation';
      readonly key: ConversationKey;
      readonly saved: SavedConversation | null;
    }
  | {
      readonly kind: 'draft';
      readonly hostId: HostId;
      readonly workspaceId: WorkspaceId | null;
    };

/**
 * 一打开焦点要不要进输入框：宫格里刚加的新草稿要（加它就是要开始打字）；刷新恢复的（带着存档）不抢焦点；
 * 打开已有对话的不归这里管，由打开的一方交来的 reveal 管。
 */
export function isInputWantedOn(opening: ChatOpening, isRestored: boolean): boolean {
  return opening.kind === 'draft' && !isRestored;
}

/**
 * 认这张卡显示哪个对话。先看卡自己记下的：记了对话就打开它；记的是没发的草稿，就再开一份新草稿（见
 * {@link draftOpeningOf}）。没记就按 params：给了对话就是它，`{}`（宫格里刚加的）就在本机开一份新草稿。
 * @throws 要开新草稿，本机 host 一次都没连上过、也没记下 host 时
 */
export function chatOpeningOf(
  params: ChatParams,
  saved: SavedConversation | null,
  localHostId: HostId | null,
): ChatOpening {
  if (saved !== null && saved.agentId !== null) {
    const key = { hostId: saved.hostId, agentId: saved.agentId };
    return { kind: 'conversation', key, saved };
  }
  const { hostId, agentId } = params;
  const isGivenConversation = hostId !== undefined && agentId !== undefined;
  if (isGivenConversation && saved === null) {
    return { kind: 'conversation', key: { hostId, agentId }, saved: null };
  }
  return draftOpeningOf(hostId, saved, localHostId);
}

/**
 * 开新草稿开在哪、带不带目录：从树上、分叉开的（params 给了 host）开在那台 host；宫格里加的本来就是本机的新对话，
 * 本机连上了就开在本机，刷新时本机还没连上才开在记下的那台。记下的目录在开草稿的那台 host 上才带，不然不放项目。
 * @throws 本机 host 一次都没连上过、也没记下 host 时
 */
function draftOpeningOf(
  paramsHostId: HostId | undefined,
  saved: SavedConversation | null,
  localHostId: HostId | null,
): ChatOpening {
  const hostId = paramsHostId ?? localHostId ?? saved?.hostId ?? null;
  if (hostId === null) {
    throw new Error('本机 host 还没连上过，不知道新对话开在哪台电脑上；连上以后再试');
  }
  const isSavedHost = saved !== null && saved.hostId === hostId;
  return { kind: 'draft', hostId, workspaceId: isSavedHost ? saved.workspaceId : null };
}

/**
 * 这张卡此刻要记下的对话，见 {@link savedConversationSchema}：显示的是草稿就记它开在哪、选了哪个目录；草稿建出来
 * （后台有了）就记上它，之后不再变；正在建、不在了、本来就是后台有的，照旧。
 */
export function savedConversationOf(
  recorded: SavedConversation | null,
  key: ConversationKey,
  conversation: Conversation | undefined,
): SavedConversation | null {
  if (conversation?.phase === 'draft') {
    return { hostId: key.hostId, agentId: null, workspaceId: conversation.draft.workspaceId };
  }
  const isJustStarted =
    recorded !== null && recorded.agentId === null && conversation?.phase === 'live';
  if (!isJustStarted) {
    return recorded;
  }
  return { hostId: key.hostId, agentId: key.agentId, workspaceId: null };
}
