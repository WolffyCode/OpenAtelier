import type { CardState, ResizeEdge } from '@openatelier/client-core';
import { IconButton, useText } from '@openatelier/ui';
import {
  memo,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { useDrag } from '../canvas/drag-store.ts';
import type { PixelRect } from '../canvas/grid-geometry.ts';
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
const ICON_MAXIMIZE = 'maximize-2';
const ICON_RESTORE = 'minimize-2';
const ICON_CLOSE = 'x';
const EDITABLE_SELECTOR = 'input, textarea, select, [contenteditable="true"]';
const HEADER_CONTROLS = 'button, [data-tab-id]';
const BUTTONS = 'button';

/** 卡片怎么摆：在哪个区、是不是放大、是不是被放大的卡挡住、能不能拖动位置。 */
export interface CardPlacement {
  readonly pixels: PixelRect;
  readonly isMaximized: boolean;
  readonly isHidden: boolean;
  readonly isMovable: boolean;
  /** 画布上只有一张卡、或者有卡在放大时不能缩放。 */
  readonly isResizable: boolean;
}

function useContentSize(card: CardState): {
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
  return { bodyRef, size: { ...pixels, cols: card.rect.w, rows: card.rect.h } };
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
      <IconButton
        icon={ICON_PIN}
        label={card.isPinned ? text.unpin : text.pin}
        aria-pressed={card.isPinned}
        onClick={() => actions.togglePin(card)}
      />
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
  readonly placement: CardPlacement;
  readonly actions: CardActions;
}): ReactNode {
  const { card, placement, actions } = props;
  const text = useText(messages);
  const openMenu = useCardMenu(card, actions);
  const startMove = useCardMove(card, actions);
  const startTabDrag = useTabDrag(card, actions);
  const isMergeTarget = useDrag((state) => state.mergeTargetCardId === card.id);
  return (
    <header
      className={styles.header}
      data-card-header={card.id}
      data-merge-target={isMergeTarget}
      onPointerDown={(event) => {
        if (placement.isMovable && !isOnControl(event.target, HEADER_CONTROLS)) {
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
      {isMergeTarget ? <span className={styles.mergeHint}>{text.mergeHint}</span> : null}
      {placement.isMaximized ? (
        <span className={styles.maximizedTag}>{text.maximizedTag}</span>
      ) : null}
      <CardHeaderButtons card={card} isMaximized={placement.isMaximized} onOpenMenu={openMenu} />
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

/** 一张卡：外壳画框、标题栏、页签条和右上角的按钮；内容区交给当前页签的组件。 */
export const CardFrame = memo(function CardFrame(props: {
  readonly card: CardState;
  readonly placement: CardPlacement;
}): ReactNode {
  const { card, placement } = props;
  const services = useWorkbench();
  const text = useText(messages);
  const actions = useCardActions();
  const focusCard = useUi((state) => state.focusCard);
  const isFocused = useUi((state) => state.focusedCardId === card.id);
  const isLifted = useDrag((state) => state.liftedCardId === card.id);
  const { bodyRef, size } = useContentSize(card);
  return (
    <section
      role={CARD_ROLE}
      aria-label={text.cardMenuHeading}
      tabIndex={-1}
      className={styles.card}
      style={placement.pixels}
      data-card-id={card.id}
      data-pinned={card.isPinned}
      data-focused={isFocused}
      data-lifted={isLifted}
      data-maximized={placement.isMaximized}
      data-hidden={placement.isHidden}
      data-movable={placement.isMovable}
      onPointerDownCapture={() => focusCard(card.id)}
      onKeyDown={(event) => runShortcut(card, event, services)}
    >
      <div className={styles.inner}>
        <CardHeader card={card} placement={placement} actions={actions} />
        <div className={styles.body} ref={bodyRef}>
          <TabBody card={card} tabId={card.activeTabId} size={size} />
        </div>
      </div>
      {placement.isResizable ? <ResizeHandles card={card} actions={actions} /> : null}
    </section>
  );
});
