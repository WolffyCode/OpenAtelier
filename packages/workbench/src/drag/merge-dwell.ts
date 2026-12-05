import type { CardId } from '@openatelier/sdk';
import type { MergeTarget } from '../canvas/drag-store.ts';

// 合并区生效（指针先在卡中间停了 0.15 秒，见 zone-settle.ts）以后，再停这么久才算合并：
// 卡上那层高亮亮满、指针上方的圈走满用的时间一样长（card.module.css 的 mergeFill、canvas.module.css 的 mergeRing），需求 0013
const MERGE_DWELL_MS = 350;

/**
 * 合并的计时：一张卡的合并区生效时开始计时，换了卡或离开合并区就从头算，停够 {@link MERGE_DWELL_MS} 才算数。
 * 拖整张卡、拖页签、拖悬浮卡三处共用；每次状态变了调 `onChange`，界面按它画整卡的高亮。
 */
export class MergeDwell {
  private target: MergeTarget | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private readonly onChange: (target: MergeTarget | null) => void;

  constructor(onChange: (target: MergeTarget | null) => void) {
    this.onChange = onChange;
  }

  /** 指针现在在哪张卡的合并区里；不在任何合并区时给 `null`。 */
  track(cardId: CardId | null): void {
    if (cardId === this.target?.cardId) {
      return;
    }
    this.stop();
    this.target = cardId === null ? null : { cardId, isReady: false };
    this.onChange(this.target);
    if (cardId !== null) {
      this.timer = setTimeout(() => {
        this.target = { cardId, isReady: true };
        this.onChange(this.target);
      }, MERGE_DWELL_MS);
    }
  }

  /** 停够了的那张卡；还没停够、不在合并区时是 `null`。 */
  get readyCardId(): CardId | null {
    return this.target?.isReady === true ? this.target.cardId : null;
  }

  /** 拖动结束：停掉计时，不再回调。 */
  stop(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
  }
}
