import type { DropZone } from '@openatelier/client-core';

// 指针停在一道缝上这么久，别的卡才开始让位；停在一张卡中间这么久，它才开始染绿。
// 一路拖过去不停，经过的卡都不动、不亮（需求 0013）
const SEAM_SETTLE_MS = 90;
const MERGE_SETTLE_MS = 150;
// 「停」是指针真的停住：从开始等算起挪动没超过这么多像素。慢慢斜着穿过一道缝也要九十毫秒以上，
// 只看区没换会把路过当成停下，让出空位把要去的卡挤走（需求 0014）
const STILL_PX = 8;

/** 指针在画布上的位置，像素；只用来看它停没停住，坐标系前后一致就行。 */
interface Point {
  readonly x: number;
  readonly y: number;
}

/** 默认怎么判断两个区是不是同一个：同一张卡的同一道缝、同一张卡的合并、同一种别的区。 */
export function zoneKeyOf(zone: DropZone): string {
  if (zone.kind === 'insert') {
    return `insert:${zone.cardId}:${zone.side}`;
  }
  return zone.kind === 'merge' ? `merge:${zone.cardId}` : zone.kind;
}

/** 这个区要停多久才生效：空白处、画布外马上生效。 */
function settleMsOf(zone: DropZone): number {
  if (zone.kind === 'insert') {
    return SEAM_SETTLE_MS;
  }
  return zone.kind === 'merge' ? MERGE_SETTLE_MS : 0;
}

/**
 * 区要停一会儿才生效：指针算出的区每次交给 {@link offer}，它返回此刻生效的区；指针在新的区里停住、停够了才换过去，
 * 停够的那一刻调 `onSettled`，让拖动会话按最后一次的指针再算一遍。拖整张卡、拖页签、拖悬浮卡三处共用。
 *
 * 两个区算不算同一个由 `keyOf` 定：拖动会话按落点比插入（需求 0014），挨着的两张卡共用的那道缝不管指针在中线哪边，
 * 都是同一个插入，不重新计时。
 */
export class ZoneSettle {
  private active: DropZone | undefined;
  private pending:
    { readonly key: string; readonly since: number; readonly anchor: Point } | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private readonly onSettled: () => void;
  private readonly keyOf: (zone: DropZone) => string;

  constructor(
    initial: DropZone | undefined,
    onSettled: () => void,
    keyOf: (zone: DropZone) => string = zoneKeyOf,
  ) {
    this.active = initial;
    this.onSettled = onSettled;
    this.keyOf = keyOf;
  }

  /** 指针这一刻在哪、算出的区；返回此刻生效的区（还没停够时是上一个生效的）。 */
  offer(zone: DropZone, pointer: Point): DropZone | undefined {
    const key = this.keyOf(zone);
    const settleMs = settleMsOf(zone);
    const isAlreadyActive = this.active !== undefined && this.keyOf(this.active) === key;
    if (isAlreadyActive || settleMs === 0) {
      return this.settleNow(zone);
    }
    const now = performance.now();
    const { pending } = this;
    const isStillOnIt =
      pending?.key === key &&
      Math.hypot(pointer.x - pending.anchor.x, pointer.y - pending.anchor.y) <= STILL_PX;
    if (pending === undefined || !isStillOnIt) {
      this.clearPending();
      this.pending = { key, since: now, anchor: pointer };
      this.timer = setTimeout(this.onSettled, settleMs);
      return this.active;
    }
    if (now - pending.since >= settleMs) {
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
