import type { PixelRect } from '@openatelier/sdk';

/**
 * 设置只在界面上的临时状态（需求 0263 从共用的界面状态里拆出来，0269 跟着设置进插件）：不进模型、不持久化，只在开面板、播动画
 * 那一刻读，不用订。
 */
export class SettingsUi {
  private isSearchExpected = false;
  private anchor: PixelRect | null = null;

  /** 下次打开设置时光标放进搜索框：用键盘打开的才放（需求 0048）。 */
  expectSearch(): void {
    this.isSearchExpected = true;
  }

  /** 这次打开要不要把光标放进搜索框；问过一次就忘掉。 */
  takeSearchExpectation(): boolean {
    const isExpected = this.isSearchExpected;
    this.isSearchExpected = false;
    return isExpected;
  }

  /**
   * 齿轮此刻的框（视口坐标）：面板从这里长出来、缩回去。浮岛经设置入口的 `reportAnchor` 报（需求 0269，过渡：0276 齿轮归设置以后
   * 设置自己量）。
   */
  reportAnchor(box: PixelRect | null): void {
    this.anchor = box;
  }

  /** 齿轮此刻的框；没有时是 `null`，面板从中间出来。 */
  anchorNow(): PixelRect | null {
    return this.anchor;
  }
}
