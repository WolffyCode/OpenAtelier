import {
  type PixelRect,
  type WindowEdge,
  avoidContract,
  settingsEntryContract,
  windowContract,
} from '@openatelier/sdk';
import { prefersReducedMotion, useText, useAvoid, useControlsBand } from '@openatelier/ui';
import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { messages } from '../messages.ts';
import { SettingsPage } from '../settings/settings-page.tsx';
import { OverlayFrame } from './overlay-frame.tsx';
import { useSettingsUiStore } from '../settings/settings-ui-store.ts';
import styles from './overlay.module.css';
import { useShellService } from '../shell-service.ts';

// 面板从齿轮长出来、缩回齿轮里（设置界面重新设计第 3.7 节）：从 0.42 倍放大、淡入 420 毫秒；缩回去 260 毫秒、先慢后快
const OPEN_MS = 420;
const CLOSE_MS = 260;
const OPEN_EASING = 'cubic-bezier(0.16, 1, 0.3, 1)';
const CLOSE_EASING = 'cubic-bezier(0.4, 0, 1, 1)';
const GROW_FROM_SCALE = 0.42;
const HALF = 2;
const CENTER = 'center';

// 面板跟浮岛（收成圆点时是圆点）之间至少隔 8：浮岛停的那条边，窗口再小四个角也不被它压住
const ISLAND_GAP_PX = 8;

/** 从窗口那条边量到浮岛里侧再加 8：面板在这条边上至少要留这么多。窗口多大由样式算，这里只用浮岛交出来的框。 */
const CLEARANCE_ON_EDGE: Readonly<Record<WindowEdge, (island: PixelRect) => string>> = {
  top: (island) => `${String(island.y + island.height + ISLAND_GAP_PX)}px`,
  left: (island) => `${String(island.x + island.width + ISLAND_GAP_PX)}px`,
  bottom: (island) => `calc(100vh - ${String(island.y - ISLAND_GAP_PX)}px)`,
  right: (island) => `calc(100vw - ${String(island.x - ISLAND_GAP_PX)}px)`,
};

/**
 * 面板四边要让开的（交给压暗层的样式变量，最小留白 56 或 12 写在样式里）：浮岛停的那条边让开浮岛，顶上让开红绿灯那一条。
 * 浮岛挪了、收成圆点、窗口变了大小，浮岛都会重新交框，面板跟着重新摆。
 */
function usePanelClearance(): CSSProperties {
  const avoid = useShellService(avoidContract);
  const island = useAvoid(avoid, (area) => area.box);
  const edge = useAvoid(avoid, (area) => area.edge);
  const trafficBandTop = useControlsBand(useShellService(windowContract));
  const clearance: Record<string, string> = {
    '--panel-clear-traffic': `${String(trafficBandTop)}px`,
  };
  if (island !== null) {
    clearance[`--panel-clear-${edge}`] = CLEARANCE_ON_EDGE[edge](island);
  }
  const style: CSSProperties = clearance;
  return style;
}

/** 面板放大缩小的原点：齿轮（收成圆点时是圆点）的中心，按面板自己的左上角算；没有浮岛时从面板正中。 */
function transformOriginOf(panel: DOMRect, origin: PixelRect | null): string {
  if (origin === null) {
    return CENTER;
  }
  const x = origin.x + origin.width / HALF - panel.left;
  const y = origin.y + origin.height / HALF - panel.top;
  return `${String(x)}px ${String(y)}px`;
}

/** 面板和压暗层动到一半时的样子：换方向时从这里接着走，不跳回起点。 */
interface MotionFrame {
  readonly panel: Keyframe;
  readonly scrim: Keyframe;
}

/** 面板还在动（播着或停着）时读出此刻的样子；已经播完的不算。要在取消动画之前读。 */
function frameInMotion(
  parts: { readonly scrim: HTMLElement; readonly panel: HTMLElement },
  panelAnimation: Animation,
): MotionFrame | null {
  const isMoving = panelAnimation.playState === 'running' || panelAnimation.playState === 'paused';
  if (!isMoving) {
    return null;
  }
  const panelStyle = getComputedStyle(parts.panel);
  return {
    panel: { opacity: panelStyle.opacity, transform: panelStyle.transform },
    scrim: { opacity: getComputedStyle(parts.scrim).opacity },
  };
}

/** 没被打断时一个方向的起点和终点：开是从缩小、透明到原样，关反过来；「减少动态效果」时只有透明度。 */
function motionEnds(isClosing: boolean): MotionFrame & { readonly to: MotionFrame } {
  const isReduced = prefersReducedMotion();
  const hidden: Keyframe = isReduced
    ? { opacity: 0 }
    : { opacity: 0, transform: `scale(${String(GROW_FROM_SCALE)})` };
  const shown: Keyframe = isReduced ? { opacity: 1 } : { opacity: 1, transform: 'none' };
  const away: MotionFrame = { panel: hidden, scrim: { opacity: 0 } };
  const there: MotionFrame = { panel: shown, scrim: { opacity: 1 } };
  return isClosing ? { ...there, to: away } : { ...away, to: there };
}

/**
 * 播一次开或关的动画：只动 transform 和 opacity，「减少动态效果」时只淡入淡出。原点是 `origin` 的中心（没有就是面板正中）。
 * `from` 是换方向时上一段停下的样子：从它接着走，不跳回起点。返回面板和压暗层这两段动画；关的那段停在最后一帧，
 * 等外面把面板拿掉。
 */
function playPanelMotion(
  parts: { readonly scrim: HTMLElement; readonly panel: HTMLElement },
  motion: {
    readonly isClosing: boolean;
    readonly origin: PixelRect | null;
    readonly from: MotionFrame | null;
  },
): { readonly panel: Animation; readonly scrim: Animation } {
  const { scrim, panel } = parts;
  const { isClosing, from } = motion;
  // 换方向时原点不动：面板还在原来那条缩放的路上
  if (from === null) {
    panel.style.transformOrigin = transformOriginOf(panel.getBoundingClientRect(), motion.origin);
  }
  const ends = motionEnds(isClosing);
  const start = from ?? ends;
  const timing: KeyframeAnimationOptions = isClosing
    ? { duration: CLOSE_MS, easing: CLOSE_EASING, fill: 'forwards' }
    : { duration: OPEN_MS, easing: OPEN_EASING };
  return {
    panel: panel.animate([start.panel, ends.to.panel], timing),
    scrim: scrim.animate([start.scrim, ends.to.scrim], timing),
  };
}

/**
 * 设置一开就从齿轮长出来，一关就缩回去、播完调 `onClosed` 由外面把面板拿掉；缩到一半又打开（长到一半又关）时，
 * 从此刻的样子接着往回走，不先跳回起点。
 */
function usePanelMotion(input: {
  readonly scrim: HTMLDivElement | null;
  readonly panel: HTMLDivElement | null;
  readonly isClosing: boolean;
  readonly onClosed: () => void;
}): void {
  const { scrim, panel, isClosing, onClosed } = input;
  const settingsUi = useSettingsUiStore();
  // 上一段被换方向打断时停在哪：下一段从这里接着走
  const interrupted = useRef<MotionFrame | null>(null);
  useLayoutEffect(() => {
    if (scrim === null || panel === null) {
      return undefined;
    }
    const animations = playPanelMotion(
      { scrim, panel },
      {
        isClosing,
        origin: settingsUi.getState().anchor,
        from: interrupted.current,
      },
    );
    interrupted.current = null;
    if (isClosing) {
      animations.panel.addEventListener('finish', onClosed);
    }
    return () => {
      // 先记下此刻的样子再取消：取消以后读到的是没动画时的样子
      interrupted.current = frameInMotion({ scrim, panel }, animations.panel);
      animations.panel.removeEventListener('finish', onClosed);
      animations.panel.cancel();
      animations.scrim.cancel();
    };
  }, [settingsUi, scrim, panel, isClosing, onClosed]);
}

/**
 * 设置面板（需求 0219，设置界面重新设计第 3.1 节）：浮在压暗的画布上，居中，最大 1080 × 860、离窗口四边至少 56
 * （窗口小时 12），浮岛停的那条边让开浮岛、顶上让开红绿灯那一条，
 * 从浮岛的齿轮长出来、缩回齿轮里。点暗处关；Esc 由设置自己一层层往外退，第一层再按就关。里面照旧是设置页。
 */
export function SettingsPanel(props: {
  readonly isClosing: boolean;
  readonly onClosed: () => void;
}): ReactNode {
  const settings = useShellService(settingsEntryContract);
  const text = useText(messages);
  const [scrim, setScrim] = useState<HTMLDivElement | null>(null);
  const [panel, setPanel] = useState<HTMLDivElement | null>(null);
  usePanelMotion({ scrim, panel, isClosing: props.isClosing, onClosed: props.onClosed });
  const clearance = usePanelClearance();
  const close = useCallback(() => settings.close(), [settings]);
  return (
    <OverlayFrame
      label={text.settings}
      onDismiss={close}
      scrimClassName={styles.settingsScrim}
      scrimStyle={clearance}
      boxClassName={styles.settingsPanel}
      onScrim={setScrim}
      onBox={setPanel}
    >
      <SettingsPage areaClassName={styles.settingsArea} statusClassName={styles.settingsStatus} />
    </OverlayFrame>
  );
}

/**
 * 设置面板这会儿画不画、是不是在缩回去：设置一关就开始缩，播完才拿掉；缩回去的半路又打开就接着画。
 * 画着的整段时间画布都算被盖着。
 */
export function useSettingsPanelPhase(isOpen: boolean): {
  readonly isShown: boolean;
  readonly isClosing: boolean;
  readonly onClosed: () => void;
} {
  const [isClosing, setIsClosing] = useState(false);
  const [wasOpen, setWasOpen] = useState(isOpen);
  // 跟着设置开没开推出来的状态：在渲染时就换，不等下一帧，关上的那一帧面板不会先消失
  if (wasOpen !== isOpen) {
    setWasOpen(isOpen);
    setIsClosing(!isOpen);
  }
  const onClosed = useCallback(() => setIsClosing(false), []);
  return { isShown: isOpen || isClosing, isClosing, onClosed };
}
