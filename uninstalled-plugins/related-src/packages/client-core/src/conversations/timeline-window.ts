import type { ChatItem, Cursor, StoredFile, TimelinePage } from '@openatelier/protocol';
import type { ConversationItem, ConversationWindow, LocalUserMessage } from '@openatelier/sdk';

const LOCAL_ID_PREFIX = 'local:';

/** 还什么条目都没有的窗口。 */
export const EMPTY_WINDOW: ConversationWindow = {
  epoch: null,
  items: [],
  start: null,
  end: null,
  hasOlder: false,
  isLoadingOlder: false,
};

function isLocal(item: ConversationItem): item is LocalUserMessage {
  return item.position === null;
}

function hostItemsOf(window: ConversationWindow): ChatItem[] {
  return window.items.filter((item): item is ChatItem => !isLocal(item));
}

function localsOf(window: ConversationWindow): LocalUserMessage[] {
  return window.items.filter(isLocal);
}

function echoedMessageIds(items: readonly ChatItem[]): Set<string> {
  const messageIds = new Set<string>();
  for (const item of items) {
    if (item.kind === 'message.user' && item.data.messageId !== null) {
      messageIds.add(item.data.messageId);
    }
  }
  return messageIds;
}

/** 拼回一个窗口的条目：host 的条目在前，还没回声的本地消息在后；回声到了的本地消息去掉。 */
function joinItems(
  hostItems: readonly ChatItem[],
  locals: readonly LocalUserMessage[],
): ConversationItem[] {
  const echoed = echoedMessageIds(hostItems);
  return [...hostItems, ...locals.filter((local) => !echoed.has(local.data.messageId))];
}

/** 按 `id` 原地替换一条，没有就按 `seqStart` 插到它的位置（就地改 `items`，它已按 `seqStart` 排好）。 */
function placeItem(items: ChatItem[], item: ChatItem): void {
  const existing = items.findLastIndex((candidate) => candidate.id === item.id);
  if (existing !== -1) {
    items[existing] = item;
    return;
  }
  const insertAt =
    items.findLastIndex((candidate) => candidate.position.seqStart <= item.position.seqStart) + 1;
  items.splice(insertAt, 0, item);
}

function upsertAll(items: readonly ChatItem[], incoming: readonly ChatItem[]): ChatItem[] {
  const merged = [...items];
  incoming.forEach((item) => placeItem(merged, item));
  return merged;
}

function sameCursor(first: Cursor | null, second: Cursor | null): boolean {
  return first?.epoch === second?.epoch && first?.seq === second?.seq;
}

/**
 * 整段替换（订阅回了整份，或者游标对不上要从最后一页重来）：host 的条目全换成这一页的，
 * 还没回声的本地消息留着（照内部引擎：提供方可能一直不回声，替换不能把它丢了）。
 */
export function replaceWithPage(
  window: ConversationWindow,
  page: TimelinePage,
  cursor: Cursor,
): ConversationWindow {
  return {
    ...window,
    epoch: page.epoch,
    items: joinItems(upsertAll([], page.items), localsOf(window)),
    start: page.start,
    end: cursor,
    hasOlder: page.hasOlder,
  };
}

/** 补上游标之后缺的那段：逐条并进来，最老那头和「还有更老的」不变。 */
export function mergePage(
  window: ConversationWindow,
  page: TimelinePage,
  cursor: Cursor,
): ConversationWindow {
  if (page.reset) {
    return replaceWithPage(window, page, cursor);
  }
  return {
    ...window,
    epoch: page.epoch,
    items: joinItems(upsertAll(hostItemsOf(window), page.items), localsOf(window)),
    end: cursor,
  };
}

/** 一条增量：新增或原地替换一条（流式回复合进来、工具调用结束）。 */
export function applyItem(
  window: ConversationWindow,
  item: ChatItem,
  cursor: Cursor,
): ConversationWindow {
  return {
    ...window,
    epoch: cursor.epoch,
    items: joinItems(upsertAll(hostItemsOf(window), [item]), localsOf(window)),
    end: cursor,
  };
}

/**
 * 撤回了对话：位置（`seqStart`）在 `fromSeq` 或之后的条目离开窗口，照内部引擎按条目开始的位置算；
 * 还没回声的本地消息没有位置，留着。`cursor` 是这条增量在条目流里的位置。
 */
export function applyRetirement(
  window: ConversationWindow,
  retirement: { readonly fromSeq: number; readonly cursor: Cursor },
): ConversationWindow {
  const kept = hostItemsOf(window).filter((item) => item.position.seqStart < retirement.fromSeq);
  return {
    ...window,
    epoch: retirement.cursor.epoch,
    items: joinItems(kept, localsOf(window)),
    end: retirement.cursor,
  };
}

/**
 * 往上翻拿到的一页并进窗口。照内部引擎：只接跟现在最老那头接得上的一页；请求发出以后窗口被整段替换过
 * （`start` 变了、`epoch` 变了，或者 host 说游标对不上），这一页就是旧的，返回 `undefined` 扔掉。
 */
export function prependOlderPage(
  window: ConversationWindow,
  page: TimelinePage,
  requestedStart: Cursor,
): ConversationWindow | undefined {
  const isStale =
    page.reset || page.epoch !== window.epoch || !sameCursor(window.start, requestedStart);
  if (isStale) {
    return undefined;
  }
  return {
    ...window,
    items: joinItems(upsertAll(hostItemsOf(window), page.items), localsOf(window)),
    start: page.start ?? window.start,
    hasOlder: page.hasOlder,
  };
}

/** 加一条自己刚发的消息（「发送中」）；随它发的图片跟回声一样放在 `images`，没有图片时不带。 */
export function addLocalMessage(
  window: ConversationWindow,
  message: {
    readonly messageId: string;
    readonly text: string;
    readonly images: readonly StoredFile[];
    readonly at: string;
  },
): ConversationWindow {
  const { messageId, text, images } = message;
  const local: LocalUserMessage = {
    id: `${LOCAL_ID_PREFIX}${messageId}`,
    kind: 'message.user',
    at: message.at,
    position: null,
    data: images.length === 0 ? { text, messageId } : { text, messageId, images },
    delivery: 'sending',
  };
  return { ...window, items: joinItems(hostItemsOf(window), [...localsOf(window), local]) };
}

/** host 收下了这条消息：还没回声的话标成 `sent`，接着等回声。 */
export function markLocalMessageSent(
  window: ConversationWindow,
  messageId: string,
): ConversationWindow {
  const index = window.items.findIndex(
    (item) => isLocal(item) && item.data.messageId === messageId,
  );
  const local = window.items[index];
  if (local === undefined || !isLocal(local)) {
    return window;
  }
  return { ...window, items: window.items.with(index, { ...local, delivery: 'sent' }) };
}

/** 去掉一条自己刚发的消息：请求失败了，或者它排进了队列（排队里会显示它）。已经回声的不受影响。 */
export function removeLocalMessage(
  window: ConversationWindow,
  messageId: string,
): ConversationWindow {
  const items = window.items.filter((item) => !isLocal(item) || item.data.messageId !== messageId);
  return items.length === window.items.length ? window : { ...window, items };
}
