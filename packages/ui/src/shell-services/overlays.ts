import { pageContractOf, type DisplayText } from '@openatelier/sdk';
import { shellOverlaysRules } from '@openatelier/protocol';
import { useSyncExternalStore } from 'react';
import type { WindowEdge } from '../edge-popover.ts';
import type { PlaceMenu, PopupMenuEntry } from '../popup-menu.tsx';

/** 菜单里的一行：公共弹出菜单的一项，加上选了它做什么（需求 0075）。 */
export type MenuEntry =
  | (Extract<PopupMenuEntry, { readonly kind: 'item' }> & { readonly onSelect: () => void })
  | { readonly kind: 'separator' };

/** 一个打开着的菜单：在哪弹出、给读屏的名字、有哪些行，对着谁开。 */
export interface MenuRequest {
  readonly anchor: { readonly x: number; readonly y: number };
  readonly label: string;
  readonly entries: readonly MenuEntry[];
  /** 菜单对着的那个东西（页签、窄条的画布图标）：开着时描一圈线。 */
  readonly target?: HTMLElement | undefined;
  /** 点一下开、再点一下关的按钮（标题栏的「⋯」、浮岛上的缩放比例）：在它上面按下不算点在菜单外面。 */
  readonly opener?: HTMLElement | undefined;
  /** 量好大小以后摆在哪（从浮岛弹出的菜单往画布里面弹，需求 0195）；不给就放在 `anchor` 上。 */
  readonly place?: PlaceMenu | undefined;
  /** 从贴着这条边的那一条长出来、关的时候缩回去（需求 0196）；不给就没有这段动画。 */
  readonly growFromEdge?: WindowEdge | undefined;
}

/** 确认框里的一组列表（比如关有联动的卡时「它关联着」「被这些关联」），每行可以带一个颜色点。 */
export interface ConfirmSection {
  readonly heading: string;
  readonly rows: readonly { readonly text: string; readonly color?: string | undefined }[];
}

/** 一个确认框。 */
export interface ConfirmRequest {
  readonly title: string;
  readonly body: string;
  readonly sections?: readonly ConfirmSection[] | undefined;
  /** 列表下面的说明，一句一行。 */
  readonly notes?: readonly string[] | undefined;
  readonly confirmLabel: string;
  readonly isDanger: boolean;
  readonly onConfirm: () => void;
}

/** 提示上的一个按钮（比如「撤销」）：点了做 `run`，提示随即消失。 */
export interface ToastAction {
  readonly label: string;
  readonly run: () => void;
}

/** 提示的语气：`warn` 是出了问题。 */
export type ToastTone = 'info' | 'warn';

/** 带按钮的提示：`durationMs` 以后自己消失，按钮也就点不到了。 */
export interface ActionToastRequest {
  readonly text: string;
  readonly action: ToastAction;
  readonly durationMs: number;
}

/**
 * 内核的弹层服务 `openatelier.shell/overlays`（需求 0264）：菜单、确认框、底部提示，同一时间只开一个菜单、一个确认框。写成函数
 * 属性：用的一方常单独取出一个来调（`const { openMenu } = …`），门面上的本来就是不认 this 的函数。
 */
export interface OverlaysApi {
  readonly openMenu: (menu: MenuRequest) => void;
  readonly closeMenu: () => void;
  /** 此刻开着的菜单；没开是 `null`。只在事件里读（点一下开、再点一下关；Esc 先关菜单），不随它变重画。 */
  readonly currentMenu: () => MenuRequest | null;
  /** 开确认框；开着的菜单一起关掉。 */
  readonly askToConfirm: (request: ConfirmRequest) => void;
  /** 底部提示；文字可以是待翻译的，按此刻的界面语言显示。 */
  readonly showToast: (text: DisplayText, tone?: ToastTone) => void;
  readonly showActionToast: (request: ActionToastRequest) => void;
  /**
   * 画布此刻被盖着没有（需求 0219、0281）：设置开着（含缩回齿轮的那段）、窗口的面板层有人、安全模式页开着。盖着时画布不登记
   * 自己那几层快捷键，窗口上听的键不做事，按键归盖在上面的那一层。
   */
  readonly isCanvasCovered: () => boolean;
  /** 盖没盖着变了就通知；回取消的函数。 */
  readonly subscribeCovered: (listener: () => void) => () => void;
}

/** 弹层服务的契约。 */
export const overlaysContract = pageContractOf<OverlaysApi>(shellOverlaysRules);

/** 画布此刻被盖着没有；变了就重画（需求 0281）。 */
export function useIsCanvasCovered(overlays: OverlaysApi): boolean {
  return useSyncExternalStore(overlays.subscribeCovered, overlays.isCanvasCovered);
}
