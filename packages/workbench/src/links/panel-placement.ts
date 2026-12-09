import type { LinkPanel } from './link-store.ts';

/** 联动面板想要的宽度；窗口更窄时缩到窗口宽减去两边的边距。 */
export const PANEL_WIDTH = 392;

const WINDOW_MARGIN = 8;
const ANCHOR_GAP = 9;
// 尖角离面板左右边至少这么远，不落到圆角上
const BEAK_INSET = 16;
const HALF = 2;

/** 窗口里的一块（像素，原点是窗口左上角）：锚点（「联动」按钮或页签）的框。 */
export interface WindowBox {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/**
 * 锚点是什么：`button` 是卡片标题栏右头的「联动」按钮，先试往左展开；`tab` 是页签，先试往右展开。
 */
export type PanelAnchorKind = 'button' | 'tab';

/** 面板放在哪：左上角、宽、最高多高（放不下时里面滚）、在锚点上面还是下面、往哪边展开、尖角离面板左边多远。 */
export interface PanelPlacement {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly maxHeight: number;
  readonly vertical: 'below' | 'above';
  /** `end` 右边对齐锚点、往左展开；`start` 左边对齐锚点、往右展开；`clamped` 两边都放不下，贴着窗口边。 */
  readonly horizontal: 'start' | 'end' | 'clamped';
  readonly beakX: number;
}

interface Vertical {
  readonly vertical: PanelPlacement['vertical'];
  readonly room: number;
}

// 下面放得下放下面；否则上面放得下放上面；都放不下放空间大的那边，面板限高
function verticalOf(anchor: WindowBox, height: number, windowHeight: number): Vertical {
  const below = windowHeight - anchor.bottom - ANCHOR_GAP - WINDOW_MARGIN;
  const above = anchor.top - ANCHOR_GAP - WINDOW_MARGIN;
  const isBelowRoomy = height <= below;
  const isAboveRoomy = height <= above;
  if (isBelowRoomy || (!isAboveRoomy && below >= above)) {
    return { vertical: 'below', room: below };
  }
  return { vertical: 'above', room: above };
}

function horizontalOf(
  anchor: WindowBox,
  width: number,
  context: { readonly windowWidth: number; readonly kind: PanelAnchorKind },
): Pick<PanelPlacement, 'left' | 'horizontal'> {
  const lefts = { end: anchor.right - width, start: anchor.left };
  const order =
    context.kind === 'button' ? (['end', 'start'] as const) : (['start', 'end'] as const);
  const maxLeft = context.windowWidth - WINDOW_MARGIN - width;
  const fitting = order.find((side) => lefts[side] >= WINDOW_MARGIN && lefts[side] <= maxLeft);
  if (fitting !== undefined) {
    return { left: lefts[fitting], horizontal: fitting };
  }
  const preferred = lefts[order[0]];
  return { left: Math.max(WINDOW_MARGIN, Math.min(preferred, maxLeft)), horizontal: 'clamped' };
}

/**
 * 联动面板放在哪（需求 0128）：竖着先试锚点下面、再试上面，都放不下放空间大的那边并限高；横着「联动」按钮先试往左展开、
 * 页签先试往右展开，放不下换另一边，都放不下贴着窗口边。离窗口边至少 8 像素，面板永远不出窗口；尖角对着锚点的中间。
 * @param size 面板不限高时的大小（宽按 {@link PANEL_WIDTH}，高是内容的自然高度）
 */
export function placePanel(
  anchor: WindowBox,
  size: { readonly width: number; readonly height: number },
  context: {
    readonly windowWidth: number;
    readonly windowHeight: number;
    readonly kind: PanelAnchorKind;
  },
): PanelPlacement {
  const width = Math.min(size.width, context.windowWidth - WINDOW_MARGIN * HALF);
  const { vertical, room } = verticalOf(anchor, size.height, context.windowHeight);
  const height = Math.min(size.height, room);
  const top = vertical === 'below' ? anchor.bottom + ANCHOR_GAP : anchor.top - ANCHOR_GAP - height;
  const { left, horizontal } = horizontalOf(anchor, width, context);
  const anchorMiddle = (anchor.left + anchor.right) / HALF;
  const beakX = Math.max(BEAK_INSET, Math.min(anchorMiddle - left, width - BEAK_INSET));
  return { left, top, width, maxHeight: room, vertical, horizontal, beakX };
}

/** 面板挂在哪：整张卡的挂在卡的「联动」按钮上，一个页签的挂在那个页签上（单页签的卡是标题那一块）。 */
export function panelAnchorOf(root: ParentNode | null, panel: LinkPanel): Element | null {
  const selector =
    panel.kind === 'card'
      ? `[data-link-button="${panel.cardId}"]`
      : `[data-tab-id="${panel.tabId}"], [data-sole-tab-id="${panel.tabId}"]`;
  return root?.querySelector(selector) ?? null;
}
