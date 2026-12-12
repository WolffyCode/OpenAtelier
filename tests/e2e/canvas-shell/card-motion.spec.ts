import { expect, test } from '@openatelier/testkit/e2e';
import type { Page } from '@playwright/test';
import { CARDS, WorkbenchPage } from './workbench-page.ts';

test.use({ locale: 'zh-CN' });

// 新卡出现、合并的过渡时长（workbench 的 card/arrival-motion.ts）
const CARD_ENTER_MS = 180;
const MERGE_MS = 200;

/** 页面里播过的一段动画：播在哪张卡的哪一层上、是不是合并时飞的小条、多长。 */
interface RecordedAnimation {
  readonly cardId: string | null;
  readonly isCardInner: boolean;
  readonly isMergeFlyer: boolean;
  readonly duration: unknown;
}

declare global {
  // 用例往页面里记它播过的动画
  var recordedAnimations: RecordedAnimation[] | undefined;
}

/** 从这一刻起记下页面里每一次 `element.animate`。 */
async function recordAnimations(page: Page): Promise<() => Promise<RecordedAnimation[]>> {
  await page.evaluate(() => {
    const recorded: RecordedAnimation[] = [];
    globalThis.recordedAnimations = recorded;
    const animate: unknown = Reflect.get(Element.prototype, 'animate');
    if (typeof animate !== 'function') {
      return;
    }
    Element.prototype.animate = function recordAnimation(
      this: Element,
      keyframes: Keyframe[] | PropertyIndexedKeyframes | null,
      options?: number | KeyframeAnimationOptions,
    ): Animation {
      const card = this.closest('[data-card-id]');
      recorded.push({
        cardId: card?.getAttribute('data-card-id') ?? null,
        isCardInner: card !== null && this.parentElement === card,
        isMergeFlyer: this instanceof HTMLElement && this.dataset.mergeFlyer === 'true',
        duration: typeof options === 'number' ? options : options?.duration,
      });
      const animation: unknown = Reflect.apply(animate, this, [keyframes, options]);
      if (!(animation instanceof Animation)) {
        throw new TypeError('element.animate 没返回动画');
      }
      return animation;
    };
  });
  return () => page.evaluate(() => globalThis.recordedAnimations ?? []);
}

test.describe('新增卡片和合并的过渡（需求 0218）', () => {
  test('新开一张卡：卡框里那一层播 180 毫秒的出现动画', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open({ motion: 'full' });
    const recorded = await recordAnimations(page);
    const card = await workbench.createCard(CARDS.note);
    await expect.poll(recorded).toContainEqual({
      cardId: card.cardId,
      isCardInner: true,
      isMergeFlyer: false,
      duration: CARD_ENTER_MS,
    });
  });

  test('合并松手：小条飞进页签条、播完拿掉，并过去的页签淡入，目标卡本身不播出现动画', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open({ motion: 'full' });
    const source = await workbench.placeCard(CARDS.counter, { x: 40, y: 360, w: 300, h: 200 });
    const target = await workbench.placeCard(CARDS.note, { x: 400, y: 40, w: 400, h: 260 });
    const recorded = await recordAnimations(page);
    await workbench.mergeCardInto(source.cardId, target.cardId);
    await expect(workbench.card(source.cardId)).toHaveCount(0);
    await expect
      .poll(recorded)
      .toContainEqual({ cardId: null, isCardInner: false, isMergeFlyer: true, duration: MERGE_MS });
    await expect.poll(recorded).toContainEqual({
      cardId: target.cardId,
      isCardInner: false,
      isMergeFlyer: false,
      duration: MERGE_MS,
    });
    expect((await recorded()).filter((each) => each.isCardInner)).toEqual([]);
    await expect(page.locator('[data-merge-flyer]')).toHaveCount(0);
  });
});
