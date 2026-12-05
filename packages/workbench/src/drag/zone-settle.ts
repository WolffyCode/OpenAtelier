import type { DropZone } from '@openatelier/client-core';

// 指针停在一道缝上这么久，别的卡才开始让位；停在一张卡中间这么久，它才开始染绿。
// 一路拖过去不停，经过的卡都不动、不亮（需求 0013）
const SEAM_SETTLE_MS = 90;
const MERGE_SETTLE_MS = 150;

function keyOf(zone: DropZone): string {
  if (zone.kind === 'insert') {
    return `insert:${zone.cardId}:${zone.side}`;
  }
  return zone.kind === 'merge' ? `merge:${zone.cardId}` : zone.kind;
}

/** 这个区要停多久才生效：原处、空白处、画布外马上生效。 */
function settleMsOf(zone: DropZone): number {
  if (zone.kind === 'insert') {
    return SEAM_SETTLE_MS;
  }
  return zone.kind === 'merge' ? MERGE_SETTLE_MS : 0;
}

/**
 * 区要停一会儿才生效：指针算出的区每次交给 {@link offer}，它返回此刻生效的区；新的区停够了才换过去，
 * 停够的那一刻调 `onSettled`，让拖动会话按最后一次的指针再算一遍。拖整张卡、拖页签两处共用。
 */
export class ZoneSettle {
  private active: DropZone | undefined;
  private pending: { readonly key: string; readonly since: number } | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private readonly onSettled: () => void;

  constructor(initial: DropZone | undefined, onSettled: () => void) {
    this.active = initial;
    this.onSettled = onSettled;
  }

  /** 指针这一刻算出的区；返回此刻生效的区（还没停够时是上一个生效的）。 */
  offer(zone: DropZone): DropZone | undefined {
    const key = keyOf(zone);
    const settleMs = settleMsOf(zone);
    const isAlreadyActive = this.active !== undefined && keyOf(this.active) === key;
    if (isAlreadyActive || settleMs === 0) {
      return this.settleNow(zone);
    }
    const now = performance.now();
    if (this.pending?.key !== key) {
      this.clearPending();
      this.pending = { key, since: now };
      this.timer = setTimeout(this.onSettled, settleMs);
      return this.active;
    }
    if (now - this.pending.since >= settleMs) {
      return this.settleNow(zone);
    }
    return this.active;
  }

  /** 这个区不用等，马上生效：比如拖页签停在自己的卡上，只是调顺序，不挤别的卡、不亮合并。 */
  settleNow(zone: DropZone): DropZone {
    this.clearPending();
    this.active = zone;
    return zone;
  }

  /** 拖动结束：停掉计时，不再回调。 */
  stop(): void {
    this.clearPending();
  }

  private clearPending(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.pending = undefined;
  }
}
