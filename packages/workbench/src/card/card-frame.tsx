import type { CardState, CardStatus, ResizeEdge } from '@openatelier/client-core';
import type { CardId } from '@openatelier/sdk';
import { IconButton, useText } from '@openatelier/ui';
import {
  memo,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { useCanvasEnvironment } from '../canvas/canvas-environment.ts';
import { useDrag } from '../canvas/drag-store.ts';
import { rectToPixels, type PixelRect } from '../canvas/grid-geometry.ts';
import { useCardMove } from '../drag/card-move.ts';
import { useCardResize } from '../drag/card-resize.ts';
import { useTabDrag } from '../drag/tab-drag.ts';
import { messages } from '../messages.ts';
import { useUi } from '../ui-store.ts';
import { useWorkbench } from '../workbench-context.ts';
import { useCardActions, type CardActions } from './card-actions.ts';
import { useCardMenu } from './card-menu.ts';
import styles from './card.module.css';
import { TabBody } from './tab-body.tsx';
import { TabStrip } from './tab-strip.tsx';

const RESIZE_EDGES: readonly ResizeEdge[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];
const CARD_ROLE = 'group';
const ICON_PLUS = 'plus';
const ICON_PIN = 'pin';
const ICON_FLOAT = 'square-dashed';
const ICON_MAXIMIZE = 'maximize-2';
const ICON_RESTORE = 'minimize-2';
const ICON_CLOSE = 'x';
const PINNED: CardStatus = 'pinned';
const FLOATING: CardStatus = 'floating';
const EDITABLE_SELECTOR = 'input, textarea, select, [contenteditable="true"]';
const HEADER_CONTROLS = 'button, [data-tab-id]';
const BUTTONS = 'button';

/** 一张卡这一刻怎么画：在哪、占几格、是不是放大、是不是被放大的卡挡住、能不能拖动和缩放。 */
export interface CardLayout {
  readonly pixels: PixelRect;
  /** 卡片占的格子数，交给页签的视图当内容尺寸用。 */
  readonly cols: number;
  readonly rows: number;
  readonly isMaximized: boolean;
  readonly isHidden: boolean;
  /** 有卡在放大时谁都不能拖、不能缩放。 */
  readonly isMovable: boolean;
  readonly isResizable: boolean;
}

/** 按下「固定」或「悬浮」后这张卡该是什么状态：已经是了就变回普通，否则换过去。 */
function statusAfterPress(card: CardState, pressed: CardStatus): CardStatus {
  return card.status === pressed ? 'normal' : pressed;
}

function useContentSize(layout: CardLayout): {
  readonly bodyRef: RefObject<HTMLDivElement | null>;
  readonly size: { width: number; height: number; cols: number; rows: number };
} {
  const bodyRef = useRef<HTMLDivElement>(null);
  const [pixels, setPixels] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const body = bodyRef.current;
    if (body === null) {
      return undefined;
    }
    const observer = new ResizeObserver(([entry]) => {
      if (entry !== undefined) {
        setPixels({ width: entry.contentRect.width, height: entry.contentRect.height });
      }
    });
    observer.observe(body);
    return () => observer.disconnect();
  }, []);
  return { bodyRef, size: { ...pixels, cols: layout.cols, rows: layout.rows } };
}

function CardStatusButtons(props: {
  readonly card: CardState;
  readonly actions: CardActions;
}): ReactNode {
  const { card, actions } = props;
  const text = useText(messages);
  const isPinned = card.status === PINNED;
  const isFloating = card.status === FLOATING;
  return (
    <>
      <IconButton
        icon={ICON_PIN}
        label={isPinned ? text.unpin : text.pin}
        aria-pressed={isPinned}
        onClick={() => actions.setCardStatus(card, statusAfterPress(card, PINNED))}
      />
      <IconButton
        icon={ICON_FLOAT}
        label={isFloating ? text.unfloat : text.float}
        aria-pressed={isFloating}
        onClick={() => actions.setCardStatus(card, statusAfterPress(card, FLOATING))}
      />
    </>
  );
}

function CardHeaderButtons(props: {
  readonly card: CardState;
  readonly isMaximized: boolean;
  readonly onOpenMenu: (anchor: { x: number; y: number }) => void;
}): ReactNode {
  const { card, isMaximized } = props;
  const text = useText(messages);
  const actions = useCardActions();
  const openFromButton = (event: MouseEvent<HTMLElement>): void => {
    const bounds = event.currentTarget.getBoundingClientRect();
    props.onOpenMenu({ x: bounds.left, y: bounds.bottom });
  };
  return (
    <>
      <IconButton icon={ICON_PLUS} label={text.addTab} aria-haspopup onClick={openFromButton} />
      <CardStatusButtons card={card} actions={actions} />
      <IconButton
        icon={isMaximized ? ICON_RESTORE : ICON_MAXIMIZE}
        label={isMaximized ? text.restore : text.maximize}
        onClick={() => actions.toggleMaximize(card)}
      />
      <IconButton
        icon={ICON_CLOSE}
        label={text.closeCard}
        onClick={() => actions.closeCard(card)}
      />
    </>
  );
}

function runShortcut(
  card: CardState,
  event: KeyboardEvent<HTMLElement>,
  services: ReturnType<typeof useWorkbench>,
): void {
  const isEditing =
    event.target instanceof Element && event.target.closest(EDITABLE_SELECTOR) !== null;
  if (isEditing || event.metaKey || event.ctrlKey || event.altKey) {
    return;
  }
  const content = services.runtime.tabContent(card.activeTabId);
  if (content?.status !== 'ready') {
    return;
  }
  const shortcut = content.component.shortcuts.find((each) => each.key === event.key);
  if (shortcut !== undefined) {
    event.preventDefault();
    content.model.dispatch(shortcut.command, shortcut.input).catch((error: unknown) => {
      services.runtime.reportError(`快捷键 ${shortcut.key} 的命令出错了`, error);
    });
  }
}

function isOnControl(target: EventTarget, selector: string): boolean {
  return target instanceof Element && target.closest(selector) !== null;
}

function CardHeader(props: {
  readonly card: CardState;
  readonly layout: CardLayout;
  readonly actions: CardActions;
}): ReactNode {
  const { card, layout, actions } = props;
  const text = useText(messages);
  const openMenu = useCardMenu(card, actions);
  const startMove = useCardMove(card, actions);
  const startTabDrag = useTabDrag(card, actions);
  return (
    <header
      className={styles.header}
      data-card-header={card.id}
      onPointerDown={(event) => {
        if (layout.isMovable && !isOnControl(event.target, HEADER_CONTROLS)) {
          startMove(event);
        }
      }}
      onDoubleClick={(event) => {
        if (!isOnControl(event.target, BUTTONS)) {
          actions.toggleMaximize(card);
        }
      }}
      onContextMenu={(event) => {
        event.preventDefault();
        event.stopPropagation();
        openMenu({ x: event.clientX, y: event.clientY });
      }}
    >
      <TabStrip card={card} actions={actions} onTabPointerDown={startTabDrag} />
      <span className={styles.spacer} />
      {layout.isMaximized ? <span className={styles.maximizedTag}>{text.maximizedTag}</span> : null}
      <CardHeaderButtons card={card} isMaximized={layout.isMaximized} onOpenMenu={openMenu} />
    </header>
  );
}

function ResizeHandles(props: {
  readonly card: CardState;
  readonly actions: CardActions;
}): ReactNode {
  const text = useText(messages);
  const { startResize, extendEdge } = useCardResize(props.card, props.actions);
  return RESIZE_EDGES.map((edge) => (
    <span
      key={edge}
      className={styles.resizeHandle}
      data-edge={edge}
      title={text.resizeHandle}
      onPointerDown={(event) => startResize(event, edge)}
      onDoubleClick={() => extendEdge(edge)}
    />
  ));
}

const MERGE_PENDING = 'pending';
const MERGE_READY = 'ready';

/** 指针在这张卡的合并区里时盖住整张卡的提示：慢慢亮满，停够了才显示「松手并成页签」。 */
function MergeOverlay(props: { readonly cardId: CardId }): ReactNode {
  const text = useText(messages);
  const mergeState = useDrag((state) => {
    if (state.mergeTarget?.cardId !== props.cardId) {
      return null;
    }
    return state.mergeTarget.isReady ? MERGE_READY : MERGE_PENDING;
  });
  if (mergeState === null) {
    return null;
  }
  return (
    <div className={styles.mergeOverlay} data-merge-target={mergeState}>
      {mergeState === MERGE_READY ? (
        <span className={styles.mergeHint}>{text.mergeHint}</span>
      ) : null}
    </div>
  );
}

/** 一张卡：外壳画框、标题栏、页签条和右上角的按钮；内容区交给当前页签的组件。 */
export const CardFrame = memo(function CardFrame(props: {
  readonly card: CardState;
  readonly layout: CardLayout;
}): ReactNode {
  const { card, layout } = props;
  const services = useWorkbench();
  const text = useText(messages);
  const actions = useCardActions();
  const { metrics, layerTransitions } = useCanvasEnvironment();
  const cardRef = useRef<HTMLElement>(null);
  const focusCard = useUi((state) => state.focusCard);
  const isFocused = useUi((state) => state.focusedCardId === card.id);
  const isLifted = useDrag((state) => state.liftedCardId === card.id);
  // 别人正拖着的卡把这张挤开了：先按挤开后的位置画，带着过渡让开，松手时模型里也是这个位置
  const pushedRect = useDrag((state) => state.pushedRects.get(card.id));
  const { bodyRef, size } = useContentSize(layout);
  // 换状态时卡挪到了另一层，这里是新画出来的元素：从换层前的位置滑过来
  useLayoutEffect(() => {
    if (cardRef.current !== null) {
      layerTransitions.play(card.id, cardRef.current, card.status);
    }
  }, [layerTransitions, card.id, card.status]);
  return (
    <section
      ref={cardRef}
      role={CARD_ROLE}
      aria-label={text.cardMenuHeading}
      tabIndex={-1}
      className={styles.card}
      style={pushedRect === undefined ? layout.pixels : rectToPixels(pushedRect, metrics)}
      data-card-id={card.id}
      data-status={card.status}
      data-focused={isFocused}
      data-lifted={isLifted}
      data-maximized={layout.isMaximized}
      data-hidden={layout.isHidden}
      data-movable={layout.isMovable}
      onPointerDownCapture={() => focusCard(card.id)}
      onKeyDown={(event) => runShortcut(card, event, services)}
    >
      <div className={styles.inner}>
        <CardHeader card={card} layout={layout} actions={actions} />
        <div className={styles.body} ref={bodyRef}>
          <TabBody card={card} tabId={card.activeTabId} size={size} />
        </div>
        <MergeOverlay cardId={card.id} />
      </div>
      {layout.isResizable ? <ResizeHandles card={card} actions={actions} /> : null}
    </section>
  );
});
