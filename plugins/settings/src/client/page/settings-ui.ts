import { createChangeNotifier, type PixelRect } from '@openatelier/sdk';

/**
 * 设置只在界面上的临时状态（需求 0263 从共用的界面状态里拆出来，0269 跟着设置进插件）：不进模型、不持久化。开面板、播动画那一刻
 * 读的不用订；左栏手动收起展开的（需求 0270）关上面板再开还记着，变了通知。
 */
export class SettingsUi {
  private isSearchExpected = false;
  private readonly expanded = new Map<string, boolean>();
  private readonly expandChanges = createChangeNotifier();

  /** 左栏这一页手动收起展开过没有：展开是 `true`、收起是 `false`，没动过是 `undefined`（按「当前页的上级展开」算）。 */
  expansionOf(pageId: string): boolean | undefined {
    return this.expanded.get(pageId);
  }

  /** 手动收起展开左栏的一页。 */
  setExpansion(pageId: string, isExpanded: boolean): void {
    this.expanded.set(pageId, isExpanded);
    this.expandChanges.notify();
  }

  /** 手动收起展开变了就通知；回取消的函数。 */
  subscribeExpansion(listener: () => void): () => void {
    return this.expandChanges.subscribe(listener);
  }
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
   * 齿轮此刻的框（视口坐标）：面板从这里长出来、缩回去。浮岛经设置入口的 `reportAnchor` 报（需求 0269，过渡：0294 齿轮归设置以后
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
