import type { CanvasState, CardState } from '@openatelier/client-core';
import { formatMessage, type CardId } from '@openatelier/sdk';
import { Icon, useDisplayText, useText } from '@openatelier/ui';
import { useMemo, useRef, useState, type ReactNode } from 'react';
import { useCanvasEnvironment } from '../canvas/canvas-environment.ts';
import { rectToPixels, type GridMetrics } from '../canvas/grid-geometry.ts';
import { messages } from '../messages.ts';
import { useWorkbench } from '../workbench-context.ts';
import { useLinkActions } from './link-actions.ts';
import { linkColor } from './link-colors.ts';
import { kindDisplay, opensLookupOf } from './link-display.ts';
import { drawingOf, NOTHING, signatureOf, type Drawing } from './link-drawing.ts';
import type { AreaBox } from './link-geometry.ts';
import { useLinks, type Arrival, type LinkRow } from './link-store.ts';
import { linkViewsOf } from './link-views.ts';
import styles from './links.module.css';
import { useFrameLoop } from './use-frame-loop.ts';

const LABEL_ICON_SIZE = 12;
const OUTLINE_PAD = 2;
const OUTLINE_RADIUS = 10;
const DOT_RADIUS = 4;
const SOURCE_DOT_RADIUS = 3.5;
const HALF = 2;
const PLAIN_BUTTON = 'button';
const STATUS_ROLE = 'status';
const LINK_ICON = 'link';
const PICK_ICON = 'mouse-pointer-click';
const BANNER_ICON_SIZE = 14;

function boxStyle(box: AreaBox): { left: number; top: number; width: number; height: number } {
  return {
    left: box.left,
    top: box.top,
    width: box.right - box.left,
    height: box.bottom - box.top,
  };
}

function Outline(props: {
  readonly box: AreaBox;
  readonly color: string;
  readonly cardId: CardId;
}): ReactNode {
  const { box } = props;
  return (
    <rect
      className={styles.targetOutline}
      data-link-target={props.cardId}
      x={box.left - OUTLINE_PAD}
      y={box.top - OUTLINE_PAD}
      width={box.right - box.left + OUTLINE_PAD * HALF}
      height={box.bottom - box.top + OUTLINE_PAD * HALF}
      rx={OUTLINE_RADIUS}
      style={{ color: props.color }}
    />
  );
}

function Lines(props: { readonly drawing: Drawing }): ReactNode {
  const { drawing } = props;
  return (
    <svg className={styles.lines}>
      {drawing.targets.map((target) => (
        <Outline
          key={target.cardId}
          box={target.box}
          cardId={target.cardId}
          color={linkColor(target.colorSlot)}
        />
      ))}
      {drawing.lines.map(({ key, view, shape }) => (
        <g
          key={key}
          className={styles.line}
          data-link-from={view.fromTabId}
          data-link-to={view.toCardId}
          data-dim={view.isDim}
          data-flash={view.isFlash}
          style={{ color: linkColor(view.colorSlot) }}
        >
          <path className={styles.glow} d={shape.curve} />
          <path className={styles.dash} d={shape.curve} />
          <path className={styles.head} d={shape.head} />
          <circle className={styles.tail} cx={shape.start.x} cy={shape.start.y} r={DOT_RADIUS} />
        </g>
      ))}
      {drawing.sources.map((source) => (
        <circle
          key={source.tabId}
          data-link-source={source.tabId}
          className={styles.sourceDot}
          cx={source.at.x}
          cy={source.at.y}
          r={SOURCE_DOT_RADIUS}
          style={{ fill: linkColor(source.colorSlot) }}
        />
      ))}
    </svg>
  );
}

function Labels(props: { readonly drawing: Drawing }): ReactNode {
  const { runtime } = useWorkbench();
  const display = useDisplayText();
  return props.drawing.lines
    .filter(({ view }) => !view.isDim)
    .map(({ key, view, shape }) => (
      <span
        key={key}
        className={styles.label}
        style={{ left: shape.label.x, top: shape.label.y, color: linkColor(view.colorSlot) }}
      >
        <Icon name={LINK_ICON} size={LABEL_ICON_SIZE} />
        {view.kinds.map((kind) => display(kindDisplay(runtime, kind).title)).join('、')}
      </span>
    ));
}

// 新开的卡闪一下；进了已有的卡，新页签亮一下；已经开着的，页签亮一下并提示「已开着 · 切过来了」
function ArrivalMarks(props: { readonly drawing: Drawing; readonly arrival: Arrival }): ReactNode {
  const { drawing, arrival } = props;
  const text = useText(messages);
  const cardBox = drawing.cards.get(arrival.cardId);
  const tabBox = drawing.tabs.get(arrival.tabId);
  if (arrival.isNewCard && cardBox !== undefined) {
    return <div key={arrival.at} className={styles.cardFlash} style={boxStyle(cardBox)} />;
  }
  if (tabBox === undefined) {
    return null;
  }
  return (
    <>
      <div key={arrival.at} className={styles.tabPulse} style={boxStyle(tabBox)} />
      {arrival.status === 'focused' ? (
        <span
          className={styles.arrivalTag}
          style={{ left: (tabBox.left + tabBox.right) / HALF, top: tabBox.bottom }}
        >
          {text.alreadyOpen}
        </span>
      ) : null}
    </>
  );
}

function PickTargets(props: {
  readonly drawing: Drawing;
  readonly picking: LinkRow;
  readonly state: CanvasState;
}): ReactNode {
  const text = useText(messages);
  const actions = useLinkActions();
  const stopPicking = useLinks((state) => state.stopPicking);
  const ownCardId = props.state.cards.find((card) =>
    card.tabs.some((tab) => tab.id === props.picking.tabId),
  )?.id;
  return [...props.drawing.cards].map(([cardId, box]) => (
    <button
      key={cardId}
      type={PLAIN_BUTTON}
      className={styles.pickTarget}
      data-pick-card={cardId}
      style={boxStyle(box)}
      onClick={() => {
        actions.pickCard(props.picking, cardId);
        stopPicking();
      }}
    >
      <span className={styles.pickLabel}>
        {cardId === ownCardId ? text.pickOwnCard : text.pickHere}
      </span>
    </button>
  ));
}

/** 滚出视口没画出来的普通卡（需求 0023）：按模型里的位置换算到画布区里。别的层的卡一直画着，量得到。 */
function undrawnCardBox(
  card: CardState,
  view: { readonly metrics: GridMetrics; readonly scrollLeft: number },
): AreaBox | undefined {
  if (card.status !== 'normal') {
    return undefined;
  }
  const pixels = rectToPixels(card.rect, view.metrics);
  const left = pixels.left - view.scrollLeft;
  return { left, top: pixels.top, right: left + pixels.width, bottom: pixels.top + pixels.height };
}

/**
 * 盖在三层卡片上面的联动层：连线、目标卡的描边、发起页签上的小点、线上的标签、到达提示、
 * 「选择已有」时每张卡上的「开到这张」。只在要画的时候每帧量一遍卡和页签的位置，位置没变就不重画。
 */
export function LinkLayer(props: { readonly state: CanvasState }): ReactNode {
  const { state } = props;
  const { runtime } = useWorkbench();
  const { areaRef, viewportRef, metrics } = useCanvasEnvironment();
  const ui = useLinks((linkState) => linkState);
  const opensOf = useMemo(() => opensLookupOf(runtime), [runtime]);
  const [drawing, setDrawing] = useState<Drawing>(NOTHING);
  const signatureRef = useRef('');
  const views = linkViewsOf(state, ui, opensOf);
  const { arrival, flash, picking } = ui;
  const isNeeded = views.length > 0 || picking !== null || arrival !== null || flash !== null;
  useFrameLoop(isNeeded || drawing !== NOTHING, () => {
    ui.expire(performance.now());
    const root = areaRef.current;
    const next =
      root === null || !isNeeded
        ? NOTHING
        : drawingOf(root, state, {
            views,
            tabIds: arrival === null ? [] : [arrival.tabId],
            undrawnBox: (card) =>
              undrawnCardBox(card, {
                metrics,
                scrollLeft: viewportRef.current?.scrollLeft ?? 0,
              }),
          });
    const signature = signatureOf(next);
    if (signature !== signatureRef.current) {
      signatureRef.current = signature;
      setDrawing(next);
    }
  });
  const flashBox = flash === null ? undefined : drawing.cards.get(flash.cardId);
  return (
    <div className={styles.layer} aria-hidden={picking === null}>
      <Lines drawing={drawing} />
      <Labels drawing={drawing} />
      {arrival === null ? null : <ArrivalMarks drawing={drawing} arrival={arrival} />}
      {flash === null || flashBox === undefined ? null : (
        <div key={flash.at} className={styles.cardFlash} style={boxStyle(flashBox)} />
      )}
      {picking === null ? null : <PickTargets drawing={drawing} picking={picking} state={state} />}
    </div>
  );
}

/** 「选择已有」点选时顶上的提示条。 */
export function PickBanner(props: { readonly kindTitle: string }): ReactNode {
  const text = useText(messages);
  return (
    <div className={styles.banner} role={STATUS_ROLE}>
      <Icon name={PICK_ICON} size={BANNER_ICON_SIZE} />
      <span>{formatMessage(text.pickBanner, { kind: props.kindTitle })}</span>
      <kbd className={styles.kbd}>{text.escToCancel}</kbd>
    </div>
  );
}
