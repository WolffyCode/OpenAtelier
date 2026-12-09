import type { CanvasState, CardState, JumpFeature } from '@openatelier/client-core';
import { formatMessage, type CardId, type TabId } from '@openatelier/sdk';
import { Icon, useDisplayText, useText } from '@openatelier/ui';
import { useMemo, useRef, useState, type ReactNode } from 'react';
import { useCanvasEnvironment } from '../canvas/canvas-environment.ts';
import { rectToPixels, type GridMetrics } from '../canvas/grid-geometry.ts';
import { messages } from '../messages.ts';
import { useWorkbench } from '../workbench-context.ts';
import { useLinkActions } from './link-actions.ts';
import { linkColor } from './link-colors.ts';
import { kindTitle, opensLookupOf, tabOf, useFeatureRef } from './link-display.ts';
import { drawingOf, NOTHING, signatureOf, type Drawing } from './link-drawing.ts';
import type { AreaBox } from './link-geometry.ts';
import { useLinks, type Arrival, type LinkUiState } from './link-store.ts';
import { linkViewsOf, panelTabIds, type LinkView } from './link-views.ts';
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
const PICK_BAR_ICON_SIZE = 14;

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

function Labels(props: { readonly drawing: Drawing; readonly state: CanvasState }): ReactNode {
  const { runtime } = useWorkbench();
  const text = useText(messages);
  const display = useDisplayText();
  return props.drawing.lines
    .filter(({ view }) => !view.isDim)
    .map(({ key, view, shape }) => {
      const opener = tabOf(props.state, view.fromTabId);
      const names = view.kinds.map((kind) => display(kindTitle(runtime, opener, kind)));
      return (
        <span
          key={key}
          className={styles.label}
          style={{ left: shape.label.x, top: shape.label.y, color: linkColor(view.colorSlot) }}
        >
          <Icon name={LINK_ICON} size={LABEL_ICON_SIZE} />
          {names.join(text.listSeparator)}
        </span>
      );
    });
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
  readonly picking: JumpFeature;
  readonly state: CanvasState;
}): ReactNode {
  const text = useText(messages);
  const actions = useLinkActions();
  const stopPicking = useLinks((state) => state.stopPicking);
  const hoverPickCard = useLinks((state) => state.hoverPickCard);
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
      onPointerEnter={() => hoverPickCard(cardId)}
      onPointerLeave={() => hoverPickCard(null)}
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

// 面板开着时：它所属的卡描一圈细线，页签面板的那个页签、点选发起的页签描细线，鼠标停在哪一段、卡上那个页签亮浅底
function PanelMarks(props: { readonly drawing: Drawing; readonly marks: PanelMarkIds }): ReactNode {
  const { drawing, marks } = props;
  const ownerBox =
    marks.ownerCardId === undefined ? undefined : drawing.cards.get(marks.ownerCardId);
  const anchorBox =
    marks.anchorTabId === undefined ? undefined : drawing.tabs.get(marks.anchorTabId);
  const hotBox = marks.hotTabId === undefined ? undefined : drawing.tabs.get(marks.hotTabId);
  return (
    <>
      {ownerBox === undefined ? null : (
        <div className={styles.ownerRing} style={boxStyle(ownerBox)} />
      )}
      {anchorBox === undefined ? null : (
        <div className={styles.anchorTab} style={boxStyle(anchorBox)} />
      )}
      {hotBox === undefined ? null : <div className={styles.hotTab} style={boxStyle(hotBox)} />}
    </>
  );
}

/** 面板要在卡上做记号的：所属的卡、描细线的页签、亮浅底的页签。 */
interface PanelMarkIds {
  readonly ownerCardId: CardId | undefined;
  readonly anchorTabId: TabId | undefined;
  readonly hotTabId: TabId | undefined;
}

function panelMarksOf(state: CanvasState, ui: LinkUiState): PanelMarkIds {
  const { panel, picking } = ui;
  if (panel === null) {
    return { ownerCardId: undefined, anchorTabId: undefined, hotTabId: undefined };
  }
  const tabIds = panelTabIds(state, panel);
  const owner = state.cards.find((card) => card.tabs.some((tab) => tabIds.includes(tab.id)));
  const anchorTabId = picking?.tabId ?? (panel.kind === 'tab' ? panel.tabId : undefined);
  const hotTabId = picking === null ? (ui.hoveredSectionTabId ?? undefined) : undefined;
  return { ownerCardId: owner?.id, anchorTabId, hotTabId };
}

function markedTabIds(marks: PanelMarkIds, arrival: Arrival | null): TabId[] {
  return [arrival?.tabId, marks.anchorTabId, marks.hotTabId].filter(
    (tabId): tabId is TabId => tabId !== undefined,
  );
}

/**
 * 盖在三层卡片上面的联动层：连线、目标卡的描边、发起页签上的小点、线上的标签、到达提示、面板所属的卡和页签的记号、
 * 「选择已有」时每张卡上的「开到这张」。只在要画的时候每帧量一遍卡和页签的位置，位置没变就不重画。
 * 面板开着、点选进行中时线上不写字：面板和提示条已经说了。
 */
export function LinkLayer(props: { readonly state: CanvasState }): ReactNode {
  const { state } = props;
  const { runtime } = useWorkbench();
  const ui = useLinks((linkState) => linkState);
  const opensOf = useMemo(() => opensLookupOf(runtime), [runtime]);
  const views = linkViewsOf(state, ui, opensOf);
  const marks = panelMarksOf(state, ui);
  const { arrival, flash, picking } = ui;
  const drawing = useLinkDrawing(state, {
    views,
    tabIds: markedTabIds(marks, arrival),
    isNeeded: isDrawingNeeded(views, ui),
  });
  return (
    <div className={styles.layer} aria-hidden={picking === null}>
      <PanelMarks drawing={drawing} marks={marks} />
      <Lines drawing={drawing} />
      {ui.panel === null && picking === null ? <Labels drawing={drawing} state={state} /> : null}
      {arrival === null ? null : <ArrivalMarks drawing={drawing} arrival={arrival} />}
      {flash === null ? null : <FlashMark drawing={drawing} cardId={flash.cardId} at={flash.at} />}
      {picking === null ? null : <PickTargets drawing={drawing} picking={picking} state={state} />}
    </div>
  );
}

function isDrawingNeeded(views: readonly LinkView[], ui: LinkUiState): boolean {
  const isShowingSomething = ui.panel !== null || ui.picking !== null;
  const isFlashing = ui.arrival !== null || ui.flash !== null;
  return views.length > 0 || isShowingSomething || isFlashing;
}

// 在面板里点了「在画布上找到这张卡」、ctx.open.focus 切过来的卡闪一下
function FlashMark(props: {
  readonly drawing: Drawing;
  readonly cardId: CardId;
  readonly at: number;
}): ReactNode {
  const box = props.drawing.cards.get(props.cardId);
  return box === undefined ? null : (
    <div key={props.at} className={styles.cardFlash} style={boxStyle(box)} />
  );
}

// 要画的时候每帧量一遍卡和页签的位置，跟上一帧一样就不重画；不要画了再清一次就停
function useLinkDrawing(
  state: CanvasState,
  wanted: {
    readonly views: readonly LinkView[];
    readonly tabIds: readonly TabId[];
    readonly isNeeded: boolean;
  },
): Drawing {
  const { areaRef, viewportRef, metrics } = useCanvasEnvironment();
  const expire = useLinks((linkState) => linkState.expire);
  const [drawing, setDrawing] = useState<Drawing>(NOTHING);
  const signatureRef = useRef('');
  useFrameLoop(wanted.isNeeded || drawing !== NOTHING, () => {
    expire(performance.now());
    const root = areaRef.current;
    const next =
      root === null || !wanted.isNeeded
        ? NOTHING
        : drawingOf(root, state, {
            views: wanted.views,
            tabIds: wanted.tabIds,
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
  return drawing;
}

/**
 * 「选择已有」点选时底部的提示条：给谁选、点哪里，「取消」和 Esc。点到卡以外的地方它晃一下（`pickNudges` 每加一晃一次）。
 */
export function PickBar(props: {
  readonly picking: JumpFeature;
  readonly state: CanvasState;
}): ReactNode {
  const { picking } = props;
  const text = useText(messages);
  const featureRef = useFeatureRef(props.state);
  const nudges = useLinks((state) => state.pickNudges);
  const stopPicking = useLinks((state) => state.stopPicking);
  if (tabOf(props.state, picking.tabId) === undefined) {
    return null;
  }
  return (
    <div
      key={nudges}
      className={styles.pickBar}
      role={STATUS_ROLE}
      data-pick-bar
      data-nudged={nudges > 0}
    >
      <Icon name={PICK_ICON} size={PICK_BAR_ICON_SIZE} />
      <span className={styles.pickText}>
        {formatMessage(text.pickFor, { who: featureRef(picking) })}
      </span>
      <span className={styles.pickHow}>{text.pickHow}</span>
      <button type={PLAIN_BUTTON} className={styles.pickCancel} onClick={stopPicking}>
        {text.cancelPick}
      </button>
      <kbd className={styles.kbd}>{text.escKey}</kbd>
    </div>
  );
}
