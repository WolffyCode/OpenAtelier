import {
  screenPointOf,
  viewAreaOf,
  visibleShareOf,
  type CanvasState,
  type CardState,
  type TabState,
  type WorldRect,
} from '@openatelier/client-core';
import { formatMessage, type CardId } from '@openatelier/sdk';
import {
  Icon,
  useDisplayText,
  useText,
  avoidContract,
  useAvoid,
  useIsCanvasCovered,
  overlaysContract,
} from '@openatelier/ui';
import { useEffect, useLayoutEffect, useMemo, useRef, type ReactNode, type RefObject } from 'react';
import { useCanvasEnvironment, type CanvasEnvironment } from '../canvas/canvas-environment.ts';
import { revealCard } from '../canvas/reveal-card.ts';
import { useTabDisplay } from '../card/tab-display.ts';
import { canvasMessages } from '../canvas/canvas-messages.ts';
import { type EdgeBeacon, useCanvasUi } from '../canvas/canvas-ui-store.ts';
import styles from './links.module.css';
import { useShellService } from '../shell-service.ts';

// 画布边上最多摆几个胶囊，再多的收成「+N」（照 OpenCove 的 WorkspaceEdgeBeacons）
const MAX_BEACONS = 5;
// 胶囊最多留这么久（设计第 3.9 节）
const BEACON_LIFETIME_MS = 14_000;
// 目标卡露出来这么多就撤掉胶囊
const MOSTLY_VISIBLE_SHARE = 0.5;
// 胶囊中心离画布区边多远
const EDGE_INSET_PX = 28;
const HALF = 2;
const HALF_TURN_DEGREES = 180;
const DEGREES_PER_RADIAN = HALF_TURN_DEGREES / Math.PI;
const BUTTON_TYPE = 'button';
const ARROW_ICON = 'arrow-right';
const ARROW_SIZE = 13;
const TAB_ICON_SIZE = 13;

/**
 * 胶囊放在哪、箭头朝哪：从「一屏」正中往卡的中心连一条线，跟往里缩了一圈的「一屏」边框的交点。
 * 「一屏」是画布区去掉顶上红绿灯那一条（需求 0197），胶囊不会钻到红绿灯底下。
 */
function beaconPlacementOf(
  environment: CanvasEnvironment,
  rect: WorldRect,
): { x: number; y: number; angle: number } {
  const camera = environment.camera.get();
  const { width, height } = viewAreaOf(environment.areaSize, environment.viewInsetTop);
  const half = { x: width / HALF, y: height / HALF };
  const center = { x: half.x, y: environment.viewInsetTop + half.y };
  const target = screenPointOf(camera, { x: rect.x + rect.w / HALF, y: rect.y + rect.h / HALF });
  const dx = target.x - center.x;
  const dy = target.y - center.y;
  const reachX = dx === 0 ? Number.POSITIVE_INFINITY : (half.x - EDGE_INSET_PX) / Math.abs(dx);
  const reachY = dy === 0 ? Number.POSITIVE_INFINITY : (half.y - EDGE_INSET_PX) / Math.abs(dy);
  const scale = Math.min(reachX, reachY, 1);
  return {
    x: center.x + dx * scale,
    y: center.y + dy * scale,
    angle: Math.atan2(dy, dx) * DEGREES_PER_RADIAN,
  };
}

function BeaconPill(props: {
  readonly card: CardState;
  readonly tab: TabState;
  readonly isNewCard: boolean;
  readonly register: (cardId: CardId, element: HTMLButtonElement | null) => void;
}): ReactNode {
  const { card, tab, isNewCard, register } = props;
  const text = useText(canvasMessages);
  const environment = useCanvasEnvironment();
  const removeBeacon = useCanvasUi((state) => state.removeBeacon);
  const display = useTabDisplay(tab);
  const title = useDisplayText()(display.title);
  return (
    <button
      ref={(element) => register(card.id, element)}
      type={BUTTON_TYPE}
      className={styles.beacon}
      data-edge-beacon={card.id}
      onClick={() => {
        removeBeacon(card.id);
        revealCard(environment, card);
      }}
    >
      <span className={styles.beaconArrow} data-beacon-arrow>
        <Icon name={ARROW_ICON} size={ARROW_SIZE} />
      </span>
      <Icon name={display.icon} size={TAB_ICON_SIZE} />
      <span>
        {formatMessage(isNewCard ? text.edgeBeaconNewCard : text.edgeBeaconExistingCard, { title })}
      </span>
    </button>
  );
}

/** 画着的一个胶囊：哪张卡、写哪个页签、是不是开在新卡里。 */
interface ShownBeacon {
  readonly card: CardState;
  readonly tab: TabState;
  readonly isNewCard: boolean;
}

/** 胶囊跟着镜头挪、目标卡露出来一大半就撤掉：镜头一变就算一遍、直接改 DOM。 */
function useBeaconPlacement(
  shown: readonly ShownBeacon[],
  elementsRef: RefObject<Map<CardId, HTMLButtonElement>>,
): void {
  const environment = useCanvasEnvironment();
  const removeBeacon = useCanvasUi((state) => state.removeBeacon);
  useLayoutEffect(() => {
    const place = (): void => {
      for (const { card } of shown) {
        const camera = environment.camera.get();
        if (visibleShareOf(camera, card.rect, environment.areaSize) >= MOSTLY_VISIBLE_SHARE) {
          removeBeacon(card.id);
          continue;
        }
        const element = elementsRef.current.get(card.id);
        if (element !== undefined) {
          const { x, y, angle } = beaconPlacementOf(environment, card.rect);
          element.style.transform = `translate(${String(x)}px, ${String(y)}px) translate(-50%, -50%)`;
          const arrow = element.querySelector<HTMLElement>('[data-beacon-arrow]');
          if (arrow !== null) {
            arrow.style.transform = `rotate(${String(angle)}deg)`;
          }
        }
      }
    };
    place();
    return environment.camera.subscribe(place);
  }, [shown, elementsRef, environment, removeBeacon]);
}

/**
 * 这张画布的胶囊画出来那一刻起算，每个最多留 {@link BEACON_LIFETIME_MS}。`isHidden`（⌘\ 把浮岛收成了圆点）时胶囊不画，
 * 就先不记「画出来了」，14 秒不在用户看不见的时候开始算；开着设置时整个画布视图不在，同样不记。
 */
function useBeaconLifetime(beacons: readonly EdgeBeacon[], isHidden: boolean): void {
  const { canvasId } = useCanvasEnvironment();
  const markBeaconsShown = useCanvasUi((state) => state.markBeaconsShown);
  const removeBeacon = useCanvasUi((state) => state.removeBeacon);
  const hasUnshown = beacons.some((beacon) => beacon.shownAt === null);
  useEffect(() => {
    if (hasUnshown && !isHidden) {
      markBeaconsShown(canvasId, performance.now());
    }
  }, [hasUnshown, isHidden, canvasId, markBeaconsShown]);
  useEffect(() => {
    const timers = beacons.flatMap(({ cardId, shownAt }) =>
      shownAt === null
        ? []
        : [
            window.setTimeout(
              () => removeBeacon(cardId),
              Math.max(0, shownAt + BEACON_LIFETIME_MS - performance.now()),
            ),
          ],
    );
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, [beacons, removeBeacon]);
}

/** 要画的胶囊：写打开的那个页签；它已经被挪走了就写那张卡的当前页签。卡没了的不画。 */
function shownBeaconsOf(
  beacons: readonly EdgeBeacon[],
  cards: readonly CardState[],
): ShownBeacon[] {
  return beacons.flatMap((beacon) => {
    const card = cards.find((each) => each.id === beacon.cardId);
    const tab =
      card?.tabs.find((each) => each.id === beacon.tabId) ??
      card?.tabs.find((each) => each.id === card.activeTabId);
    return card === undefined || tab === undefined
      ? []
      : [{ card, tab, isNewCard: beacon.isNewCard }];
  });
}

/**
 * 画布边上的小胶囊（需求 0190，设计第 3.9 节）：不是用户亲手开的新卡不在眼前时，朝它的方向出一个；点它飞过去。
 * 落在不在前台的画布上的，切过去才画。最多摆 5 个，再多的收成「+N」；目标卡露出来一大半、或者画出来 14 秒后撤掉。
 * 跟着镜头挪的位置直接改 DOM，不走 React。⌘\ 把浮岛收成圆点时、设置面板盖着画布时一起藏起来、先不算 14 秒（需求 0195、0219，设计第 10.5 节）。
 */
export function EdgeBeacons(props: { readonly state: CanvasState }): ReactNode {
  const text = useText(canvasMessages);
  const { canvasId } = useCanvasEnvironment();
  const allBeacons = useCanvasUi((state) => state.beacons);
  const avoid = useShellService(avoidContract);
  const isHiddenWithIsland = useAvoid(avoid, (area) => area.isHidden);
  const isCovered = useIsCanvasCovered(useShellService(overlaysContract));
  const isHidden = isHiddenWithIsland || isCovered;
  const beacons = useMemo(
    () => allBeacons.filter((beacon) => beacon.canvasId === canvasId),
    [allBeacons, canvasId],
  );
  const elementsRef = useRef(new Map<CardId, HTMLButtonElement>());
  const shown = useMemo(
    () => shownBeaconsOf(beacons, props.state.cards),
    [beacons, props.state.cards],
  );
  useBeaconPlacement(shown, elementsRef);
  useBeaconLifetime(beacons, isHidden);
  if (shown.length === 0 || isHidden) {
    return null;
  }
  const hiddenCount = Math.max(0, shown.length - MAX_BEACONS);
  const register = (cardId: CardId, element: HTMLButtonElement | null): void => {
    if (element === null) {
      elementsRef.current.delete(cardId);
    } else {
      elementsRef.current.set(cardId, element);
    }
  };
  return (
    <div className={styles.beacons}>
      {shown.slice(0, MAX_BEACONS).map(({ card, tab, isNewCard }) => (
        <BeaconPill key={card.id} card={card} tab={tab} isNewCard={isNewCard} register={register} />
      ))}
      {hiddenCount > 0 ? (
        <span className={styles.beaconMore}>
          {formatMessage(text.edgeBeaconMore, { n: hiddenCount })}
        </span>
      ) : null}
    </div>
  );
}
