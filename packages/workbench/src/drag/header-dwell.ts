import type { CardId } from '@openatelier/sdk';

/**
 * 指针在别的卡的标题栏上停多久才算要并进去（需求 0188，设计第 3.2 节）：横着扫过一排标题栏不会一张张闪。
 */
export const MERGE_DWELL_MS = 120;

/**
 * 记指针停在哪张卡的标题栏上、停够了没有。换了一张卡就重新计时；停够时调 `onArmed`，拖动的会话据此重画预览
 * （指针没动也要亮起来）。
 */
export class HeaderDwell {
  private cardId: CardId | null = null;
  private armedId: CardId | null = null;
  private timer = 0;
  private readonly onArmed: () => void;

  constructor(onArmed: () => void) {
    this.onArmed = onArmed;
  }

  /** 指针此刻在哪张卡的标题栏上（不在就是 `null`）；返回已经停够了的那张，没有就是 `null`。 */
  track(cardId: CardId | null): CardId | null {
    if (cardId !== this.cardId) {
      this.stop();
      this.cardId = cardId;
      if (cardId !== null) {
        this.timer = window.setTimeout(() => {
          this.armedId = cardId;
          this.onArmed();
        }, MERGE_DWELL_MS);
      }
    }
    return this.armedId;
  }

  /** 松手、取消时：不再计时。 */
  stop(): void {
    window.clearTimeout(this.timer);
    this.armedId = null;
  }
}
