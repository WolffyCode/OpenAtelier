import {
  anchorAt,
  Icon,
  joinClassNames,
  KEY_ATTRIBUTE,
  useText,
  useVirtualRows,
  type RowAnchor,
  type RowLayout,
} from '@openatelier/ui';
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import { chatMessages } from '../../../i18n/chat-messages.ts';
import { currentEntryOf, outlineOf } from '../models/chat-outline.ts';
import { isLocalMessage, type TimelineRow } from '../models/chat-timeline.ts';
import type { ScrollState } from '../models/scroll-thumb.ts';
import { shouldFollowAfterScroll } from '../models/stick-to-bottom.ts';
import { ChatOutline } from './chat-outline.tsx';
import { OlderNotice, TimelineRowView, type RowContext } from './chat-timeline-rows.tsx';
import styles from './chat.module.css';
import { FineScrollbar } from './fine-scrollbar.tsx';

/** 时间线要的东西：行、怎么画一行、往上翻；连不上时变暗。 */
export interface TimelineProps {
  readonly rows: readonly TimelineRow[];
  readonly context: RowContext;
  readonly hasOlder: boolean;
  readonly isLoadingOlder: boolean;
  readonly isDimmed: boolean;
  readonly onLoadOlder: () => void;
}

// 一行先按这个高度估，画出来以后按实测的高度排
const ESTIMATED_ROW_PX = 44;
// 看得见的范围上下各多画这么高
const OVERSCAN_PX = 600;
// 离顶部这么近就加载更早的
const TOP_LOAD_PX = 240;
const PLAIN_BUTTON = 'button';
const ARROW_DOWN = 'arrow-down';
const ICON_SIZE = 15;
// 跳到一句话时，它上面留这么多空
const JUMP_MARGIN_PX = 22;
// 跳过去的这几次排版里，上面的行量到真实高度会把它顶走，跟着放回去
const JUMP_SETTLE_MS = 400;
const FLASH = 'data-flash';
const TEST_ID = 'chat-timeline';

function scrollStateOf(element: HTMLElement): ScrollState {
  const { scrollTop, scrollHeight, clientHeight } = element;
  return { scrollTop, scrollHeight, clientHeight };
}

const NOT_SCROLLED: ScrollState = { scrollTop: 0, scrollHeight: 0, clientHeight: 0 };

/** 列表变高（多了行、最后一条在长、量到了真实高度）时，在底部就跟着滚到底。 */
function useFollowBottom(
  scrollRef: RefObject<HTMLDivElement | null>,
  listRef: RefObject<HTMLDivElement | null>,
  isAtBottomRef: RefObject<boolean>,
): void {
  useEffect(() => {
    const list = listRef.current;
    if (list === null) {
      return undefined;
    }
    const observer = new ResizeObserver(() => {
      const element = scrollRef.current;
      if (element !== null && isAtBottomRef.current) {
        element.scrollTop = element.scrollHeight;
      }
    });
    observer.observe(list);
    return () => observer.disconnect();
  }, [listRef, scrollRef, isAtBottomRef]);
}

/**
 * 滚动的规矩：在底部时内容变多、最后一条在长都跟着滚到底；滚到顶加载更早的，加载进来以后按翻之前看着的那一行放回去。
 */
function useTimelineScroll(
  scrollRef: RefObject<HTMLDivElement | null>,
  listRef: RefObject<HTMLDivElement | null>,
  input: {
    readonly props: TimelineProps;
    readonly layout: RowLayout;
    readonly keys: readonly string[];
  },
) {
  const { props, layout, keys } = input;
  const { hasOlder, isLoadingOlder, onLoadOlder } = props;
  const isAtBottomRef = useRef(true);
  const lastRef = useRef(NOT_SCROLLED);
  const anchorRef = useRef<RowAnchor | null>(null);
  const [isAtBottom, setAtBottom] = useState(true);
  const firstKey = keys[0];
  useLayoutEffect(() => {
    const element = scrollRef.current;
    const anchor = anchorRef.current;
    const index = anchor === null ? -1 : keys.indexOf(anchor.key);
    if (element === null || anchor === null || firstKey === anchor.key || index < 0) {
      return;
    }
    anchorRef.current = null;
    const listTop = listRef.current?.offsetTop ?? 0;
    element.scrollTop = listTop + (layout.offsets[index] ?? 0) + anchor.depth;
  }, [scrollRef, listRef, firstKey, keys, layout]);
  useFollowBottom(scrollRef, listRef, isAtBottomRef);
  const onScroll = (element: HTMLElement) => {
    const now = scrollStateOf(element);
    isAtBottomRef.current = shouldFollowAfterScroll(isAtBottomRef.current, lastRef.current, now);
    lastRef.current = now;
    setAtBottom(isAtBottomRef.current);
    if (element.scrollTop <= TOP_LOAD_PX && hasOlder && !isLoadingOlder) {
      const top = element.scrollTop - (listRef.current?.offsetTop ?? 0);
      anchorRef.current = anchorAt(layout, keys, top);
      onLoadOlder();
    }
  };
  const scrollToBottom = (element: HTMLElement) => {
    isAtBottomRef.current = true;
    setAtBottom(true);
    element.scrollTop = element.scrollHeight;
  };
  return {
    isAtBottom,
    onScroll,
    scrollToBottom,
    leaveBottom: () => (isAtBottomRef.current = false),
  };
}

/**
 * 跳到某一行：它可能还没画出来，前面的行也还没量过高度，先按估的位置过去，量到真实高度以后再放准；到了闪一下。
 */
function useJump(
  scrollRef: RefObject<HTMLDivElement | null>,
  listRef: RefObject<HTMLDivElement | null>,
  topOf: (key: string) => number,
) {
  const [target, setTarget] = useState<string | null>(null);
  const targetTop = target === null ? null : topOf(target);
  useLayoutEffect(() => {
    if (targetTop !== null && scrollRef.current !== null) {
      const listTop = listRef.current?.offsetTop ?? 0;
      scrollRef.current.scrollTop = listTop + targetTop - JUMP_MARGIN_PX;
    }
  }, [scrollRef, listRef, targetTop]);
  useEffect(() => {
    if (target === null) {
      return undefined;
    }
    const timer = setTimeout(() => setTarget(null), JUMP_SETTLE_MS);
    return () => clearTimeout(timer);
  }, [target]);
  return { target, jumpTo: setTarget };
}

/** 自己刚发出去的那一条；没有在等回声的为 `null`。 */
function justSentKeyOf(rows: readonly TimelineRow[]): string | null {
  const sent = rows.findLast((row) => row.kind === 'item' && isLocalMessage(row.item));
  return sent?.key ?? null;
}

/** 往上翻着的时候发了一条：回到最新，看它和回复。 */
function useFollowOwnMessage(
  scrollRef: RefObject<HTMLDivElement | null>,
  rows: readonly TimelineRow[],
  scrollToBottom: (element: HTMLElement) => void,
): void {
  const justSentKey = justSentKeyOf(rows);
  const handledKeyRef = useRef(justSentKey);
  useLayoutEffect(() => {
    if (justSentKey === handledKeyRef.current) {
      return;
    }
    handledKeyRef.current = justSentKey;
    if (justSentKey !== null && scrollRef.current !== null) {
      scrollToBottom(scrollRef.current);
    }
  }, [scrollRef, justSentKey, scrollToBottom]);
}

function ToBottomButton(props: { readonly onClick: () => void }): ReactNode {
  const text = useText(chatMessages);
  return (
    <button
      type={PLAIN_BUTTON}
      className={styles.toBottom}
      aria-label={text.toBottom}
      title={text.toBottom}
      onClick={props.onClick}
    >
      <Icon name={ARROW_DOWN} size={ICON_SIZE} />
    </button>
  );
}

function VisibleRows(props: {
  readonly rows: readonly TimelineRow[];
  readonly context: RowContext;
  readonly virtual: ReturnType<typeof useVirtualRows>;
  /** 刚跳过来的那一行，闪一下。 */
  readonly flashKey: string | null;
}): ReactNode {
  const { virtual } = props;
  const { first, end } = virtual.range;
  return props.rows.slice(first, end).map((row, index) => (
    <div
      key={row.key}
      ref={virtual.measureRef}
      {...{ [KEY_ATTRIBUTE]: row.key }}
      {...(row.key === props.flashKey ? { [FLASH]: true } : {})}
      className={styles.row}
      style={{ top: virtual.layout.offsets[first + index] ?? 0 }}
    >
      <TimelineRowView row={row} context={props.context} />
    </div>
  ));
}

/**
 * 时间线：只画看得见的那几行，每一条交给渲染器。在底部时新内容自动跟着；不在底部时正中间一个「↓」；
 * 滚到顶自动加载更早的。左边是提问大纲，右边是细滚动条。
 */
export function ChatTimeline(props: TimelineProps): ReactNode {
  const scrollRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const keys = useMemo(() => props.rows.map((row) => row.key), [props.rows]);
  const virtual = useVirtualRows({
    keys,
    scrollRef,
    listRef,
    estimatedHeight: ESTIMATED_ROW_PX,
    overscan: OVERSCAN_PX,
  });
  const scroll = useTimelineScroll(scrollRef, listRef, { props, layout: virtual.layout, keys });
  useFollowOwnMessage(scrollRef, props.rows, scroll.scrollToBottom);
  const outline = useMemo(() => outlineOf(props.rows), [props.rows]);
  const topOf = (key: string) => virtual.layout.offsets[keys.indexOf(key)] ?? 0;
  const jump = useJump(scrollRef, listRef, topOf);
  return (
    <div className={joinClassNames(styles.timelineWrap, props.isDimmed && styles.dimmed)}>
      <div
        ref={scrollRef}
        className={styles.timeline}
        data-testid={TEST_ID}
        onScroll={(event) => {
          virtual.onScroll();
          scroll.onScroll(event.currentTarget);
        }}
      >
        <OlderNotice hasOlder={props.hasOlder} isLoading={props.isLoadingOlder} />
        <div ref={listRef} className={styles.rows} style={{ height: virtual.layout.totalHeight }}>
          <VisibleRows
            rows={props.rows}
            context={props.context}
            virtual={virtual}
            flashKey={jump.target}
          />
        </div>
      </div>
      <ChatOutline
        entries={outline}
        currentKey={currentEntryOf(outline, topOf, virtual.viewport.scrollTop)}
        onJump={(key) => {
          scroll.leaveBottom();
          jump.jumpTo(key);
        }}
      />
      <FineScrollbar scrollRef={scrollRef} />
      {scroll.isAtBottom ? null : (
        <ToBottomButton
          onClick={() => {
            if (scrollRef.current !== null) {
              scroll.scrollToBottom(scrollRef.current);
            }
          }}
        />
      )}
    </div>
  );
}
