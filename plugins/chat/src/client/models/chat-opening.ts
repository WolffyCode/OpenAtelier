import {
  agentIdSchema,
  hostIdSchema,
  z,
  type ConversationKey,
  type ConversationPhase,
  type HostId,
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
 * 宫格里加的 agent对话框记下的对话，存进页签自己的那份：宫格建页签时外壳给的 params 是 `{}`，之后也改不了，
 * 只能这样记。草稿时只记开在哪台 host 上（`agentId` 为 `null`），对话建出来以后记上是哪个。
 */
export const gridConversationSchema = z.object({
  hostId: hostIdSchema,
  agentId: agentIdSchema.nullable(),
});

/** 见 {@link gridConversationSchema}。 */
export type GridConversation = z.output<typeof gridConversationSchema>;

/**
 * 这张卡建起来时显示哪个对话：打开一个对话，或者在一台 host 上开一份新草稿。`gridConversation` 是宫格里加的卡此刻
 * 记下的；从 agent对话树、分叉打开的卡为 `null`。
 */
export type ChatOpening =
  | {
      readonly kind: 'conversation';
      readonly key: ConversationKey;
      readonly gridConversation: GridConversation | null;
    }
  | {
      readonly kind: 'draft';
      readonly hostId: HostId;
      readonly gridConversation: GridConversation;
    };

/**
 * 一打开焦点要不要进输入框：宫格里刚加的新草稿要（加它就是要开始打字）；刷新恢复的（带着存档）不抢焦点；
 * 打开已有对话的不归这里管，由打开的一方交来的 reveal 管。
 */
export function isInputWantedOn(opening: ChatOpening, isRestored: boolean): boolean {
  return opening.kind === 'draft' && !isRestored;
}

/**
 * 认这张卡显示哪个对话。params 给了对话就是它；宫格里加的（params 是 `{}`）看自己存下来的那份：记了对话就打开它，
 * 没记（还没发过）就再开一份新草稿——草稿只在内存里，刷新以后旧的 id 后台不认得。新草稿开在本机 host 上，刷新时本机
 * 还没连上就开在记下的那台上，不等。
 * @throws 要开新草稿，本机 host 一次都没连上过、也没记下 host 时
 */
export function chatOpeningOf(
  params: ChatParams,
  saved: GridConversation | null,
  localHostId: HostId | null,
): ChatOpening {
  const { hostId, agentId } = params;
  if (hostId !== undefined && agentId !== undefined) {
    return { kind: 'conversation', key: { hostId, agentId }, gridConversation: null };
  }
  if (saved !== null && saved.agentId !== null) {
    const key = { hostId: saved.hostId, agentId: saved.agentId };
    return { kind: 'conversation', key, gridConversation: saved };
  }
  const draftHostId = localHostId ?? saved?.hostId ?? null;
  if (draftHostId === null) {
    throw new Error('本机 host 还没连上过，不知道新对话开在哪台电脑上；连上以后再试');
  }
  return {
    kind: 'draft',
    hostId: draftHostId,
    gridConversation: { hostId: draftHostId, agentId: null },
  };
}

/**
 * 宫格里加的卡此刻要记下的对话：后台有了这个对话（建出来了）就记上它，之后不再变；还是草稿、正在建时只记 host。
 * 不是宫格里加的（`recorded` 为 `null`）一直不记。
 */
export function gridConversationOf(
  recorded: GridConversation | null,
  key: ConversationKey,
  phase: ConversationPhase | undefined,
): GridConversation | null {
  const isJustStarted = recorded !== null && recorded.agentId === null && phase === 'live';
  if (!isJustStarted) {
    return recorded;
  }
  return { hostId: key.hostId, agentId: key.agentId };
}
