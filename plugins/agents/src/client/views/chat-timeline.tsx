import { Icon, joinClassNames, subtleScrollbar, useText } from '@openatelier/ui';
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
import type { TimelineRow } from '../models/chat-timeline.ts';
import { anchorAt, type RowAnchor, type RowLayout } from '../models/chat-virtual.ts';
import { OlderNotice, TimelineRowView, type RowContext } from './chat-timeline-rows.tsx';
import styles from './chat.module.css';
import { KEY_ATTRIBUTE, useVirtualRows } from './use-virtual-rows.ts';

/** 时间线要的东西：行、怎么画一行、往上翻；有待处理请求时末尾写一句，连不上时变暗。 */
export interface TimelineProps {
  readonly rows: readonly TimelineRow[];
  readonly context: RowContext;
  readonly hasOlder: boolean;
  readonly isLoadingOlder: boolean;
  readonly isWaitingBelow: boolean;
  readonly isDimmed: boolean;
  readonly onLoadOlder: () => void;
}

// 一行先按这个高度估，画出来以后按实测的高度排
const ESTIMATED_ROW_PX = 44;
// 看得见的范围上下各多画这么高
const OVERSCAN_PX = 600;
// 离底部这么近就算在底部：新内容来了跟着往下
const BOTTOM_SLACK_PX = 32;
// 离顶部这么近就加载更早的
const TOP_LOAD_PX = 240;
const PLAIN_BUTTON = 'button';
const ARROW_DOWN = 'arrow-down';
const ICON_SIZE = 13;
const TEST_ID = 'chat-timeline';

function isNearBottom(element: HTMLElement): boolean {
  return element.scrollHeight - element.scrollTop - element.clientHeight <= BOTTOM_SLACK_PX;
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
  // 列表变高（多了行、最后一条在长、量到了真实高度）时，在底部就跟着滚到底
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
  }, [listRef, scrollRef]);
  const onScroll = (element: HTMLElement) => {
    const nearBottom = isNearBottom(element);
    isAtBottomRef.current = nearBottom;
    setAtBottom(nearBottom);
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
  return { isAtBottom, onScroll, scrollToBottom };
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

/**
 * 时间线：只画看得见的那几行，每一条交给渲染器。在底部时新内容自动跟着；不在底部时右下角一个「↓」；
 * 滚到顶自动加载更早的。
 */
export function ChatTimeline(props: TimelineProps): ReactNode {
  const text = useText(chatMessages);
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
  const { first, end } = virtual.range;
  return (
    <div className={joinClassNames(styles.timelineWrap, props.isDimmed && styles.dimmed)}>
      <div
        ref={scrollRef}
        className={joinClassNames(styles.timeline, subtleScrollbar)}
        data-testid={TEST_ID}
        onScroll={(event) => {
          virtual.onScroll();
          scroll.onScroll(event.currentTarget);
        }}
      >
        <OlderNotice hasOlder={props.hasOlder} isLoading={props.isLoadingOlder} />
        <div ref={listRef} className={styles.rows} style={{ height: virtual.layout.totalHeight }}>
          {props.rows.slice(first, end).map((row, index) => (
            <div
              key={row.key}
              ref={virtual.measureRef}
              {...{ [KEY_ATTRIBUTE]: row.key }}
              className={styles.row}
              style={{ top: virtual.layout.offsets[first + index] ?? 0 }}
            >
              <TimelineRowView row={row} context={props.context} />
            </div>
          ))}
        </div>
        {props.isWaitingBelow ? <div className={styles.waiting}>{text.waitingBelow}</div> : null}
      </div>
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
