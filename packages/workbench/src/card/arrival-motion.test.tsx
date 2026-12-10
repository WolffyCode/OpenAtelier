import '@openatelier/ui/theme.css';
import type { CardId } from '@openatelier/sdk';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { headerOf, LEFT_CARD, renderTwoCards, RIGHT_CARD } from '../drag/drag-testing.ts';
import { centerOf, pressAndDrag, releasePointer, type Point } from '../pointer-testing.ts';
import {
  activeCanvasOf,
  activeCanvasIdOf,
  cardElement,
  cardStateOf,
  placeCard,
  renderWorkbench,
} from '../testing.tsx';
import { CARD_ENTER_MS, cardEnterKeyframes, MERGE_MS } from './arrival-motion.ts';

const CARD = { x: 40, y: 40, w: 300, h: 240 };
const SPLIT_TO = { x: 400, y: 320, w: 300, h: 200 };
const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';
// 停够合并要的 0.12 秒再多一点
const PAST_DWELL_MS = 200;
const PAST_MERGE_MS = MERGE_MS + 100;

afterEach(() => {
  vi.restoreAllMocks();
  // 飞的小条挂在 body 上，播完才拿掉：不等它播完的用例留下的，别让下一条用例找到
  for (const flyer of document.querySelectorAll('[data-merge-flyer]')) {
    flyer.remove();
  }
});

/** `element.animate` 的一次调用：两帧、选项。 */
interface RecordedAnimation {
  readonly keyframes: readonly Keyframe[];
  readonly options: unknown;
}

/** 记下之后每一次 `element.animate`；返回按元素查的函数。 */
function recordAnimations(): (element: Element | null) => RecordedAnimation[] {
  const animate = vi.spyOn(Element.prototype, 'animate');
  return (element) =>
    animate.mock.contexts.flatMap((context, index) => {
      const call = animate.mock.calls[index];
      if (context !== element || call === undefined) {
        return [];
      }
      const [keyframes, options] = call;
      return [{ keyframes: Array.isArray(keyframes) ? keyframes : [], options }];
    });
}

/** 卡框里那一层（`.inner`）：出现动画播在它上面。 */
function innerOf(cardId: CardId): Element | null {
  return cardElement(cardId).firstElementChild;
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function preferReducedMotion(): void {
  const matchMedia = window.matchMedia.bind(window);
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => {
    // 'all' 一定成立：拿它当「开了减少动态效果」
    return matchMedia(query === REDUCED_MOTION_QUERY ? 'all' : query);
  });
}

describe('新卡出现（需求 0218）', () => {
  test('新开一张卡：卡框里那一层播 180 毫秒，从 96% 放大、从透明淡入；外层摆位置的那层不动', async () => {
    const { runtime } = await renderWorkbench();
    const animationsOn = recordAnimations();
    const cardId = await placeCard(runtime, CARD);
    expect(animationsOn(innerOf(cardId))).toEqual([
      {
        keyframes: cardEnterKeyframes(false),
        options: expect.objectContaining({ duration: CARD_ENTER_MS }),
      },
    ]);
    expect(animationsOn(cardElement(cardId))).toEqual([]);
  });

  test('页签拖出来成新卡、⇧⌘T 开回来的卡也播', async () => {
    const { runtime } = await renderWorkbench();
    const canvas = activeCanvasOf(runtime);
    const cardId = await placeCard(runtime, CARD);
    await canvas.dispatch('addTab', {
      cardId,
      tab: { kind: 'blank' },
    });
    const [firstTab] = cardStateOf(runtime, cardId).tabs;
    if (firstTab === undefined) {
      throw new Error('卡里没有页签');
    }
    const animationsOn = recordAnimations();
    await canvas.dispatch('moveTab', {
      tabId: firstTab.id,
      to: { kind: 'new-card', rect: SPLIT_TO },
    });
    const split = canvas.getState().cards.find((card) => card.id !== cardId);
    if (split === undefined) {
      throw new Error('页签没拖出来');
    }
    await expect.poll(() => animationsOn(innerOf(split.id))).toHaveLength(1);
    await canvas.dispatch('closeCard', { cardId: split.id });
    await canvas.dispatch('reopenClosed', undefined);
    await expect.poll(() => animationsOn(innerOf(split.id))).toHaveLength(1);
  });

  test('原来就在的卡不播：切到别的画布再切回来，卡重新挂上也不播', async () => {
    const { runtime } = await renderWorkbench();
    const cardId = await placeCard(runtime, CARD);
    const home = activeCanvasIdOf(runtime);
    await runtime.canvasList.dispatch('createCanvas', { name: '设计', icon: 'palette' });
    await expect.poll(() => document.querySelector(`[data-card-id="${cardId}"]`)).toBeNull();
    const animationsOn = recordAnimations();
    await runtime.canvasList.dispatch('activateCanvas', { canvasId: home });
    await expect.poll(() => document.querySelector(`[data-card-id="${cardId}"]`)).not.toBeNull();
    expect(animationsOn(innerOf(cardId))).toEqual([]);
  });

  test('减少动态效果：只淡入，不缩放', async () => {
    preferReducedMotion();
    const { runtime } = await renderWorkbench();
    const animationsOn = recordAnimations();
    const cardId = await placeCard(runtime, CARD);
    expect(animationsOn(innerOf(cardId)).map((each) => each.keyframes)).toEqual([
      [{ opacity: 0 }, { opacity: 1 }],
    ]);
  });
});

/** 按住左边那张的标题栏拖到右边那张的标题栏上，停够了要合并，不松手；返回指针停的地方。 */
async function armMergeIntoRight(left: CardId, right: CardId): Promise<Point> {
  const box = headerOf(right).getBoundingClientRect();
  const to = { x: box.left + box.width - 80, y: box.top + box.height / 2 };
  const from = headerOf(left).getBoundingClientRect();
  pressAndDrag(headerOf(left), { x: from.left + 8, y: from.top + from.height / 2 }, to);
  await wait(PAST_DWELL_MS);
  await expect.element(cardElement(right)).toHaveAttribute('data-merge-target', 'true');
  return to;
}

function insertionMarkIn(cardId: CardId): Element {
  const mark = cardElement(cardId).querySelector('[data-tab-insertion]');
  if (mark === null) {
    throw new Error('页签条里没有插入竖线');
  }
  return mark;
}

describe('合并的过渡（需求 0218）', () => {
  test('松手并进去：小条复制一份飞到插入竖线那儿、缩小淡出，播完拿掉；复制的不是卡本身', async () => {
    const { left, right } = await renderTwoCards();
    const to = await armMergeIntoRight(left, right);
    const mark = insertionMarkIn(right).getBoundingClientRect();
    const animationsOn = recordAnimations();
    releasePointer(to);
    const flyer = document.querySelector('[data-merge-flyer]');
    expect(flyer).not.toBeNull();
    expect(flyer?.querySelector('[data-card-body]')).toBeNull();
    expect(flyer?.textContent).toContain('松手并成页签');
    const [flight] = animationsOn(flyer);
    expect(flight?.options).toEqual(expect.objectContaining({ duration: MERGE_MS }));
    const end = flight?.keyframes.at(-1);
    expect(end?.opacity).toBe(0);
    expect(String(end?.transform)).toContain(`translate(${String(mark.left)}px`);
    expect(String(end?.transform)).toContain('scale(0.6)');
    await wait(PAST_MERGE_MS);
    expect(document.querySelector('[data-merge-flyer]')).toBeNull();
  });

  test('并过去的页签淡入；目标卡的绿边、绿底淡掉（只动 opacity），不是一下没了', async () => {
    const { runtime, left, right } = await renderTwoCards();
    const [leftTab] = cardStateOf(runtime, left).tabs;
    const to = await armMergeIntoRight(left, right);
    const target = cardElement(right);
    // 绿边是淡进来的：等过渡播完
    await expect.poll(() => getComputedStyle(target, '::after').opacity).toBe('1');
    const animationsOn = recordAnimations();
    releasePointer(to);
    await expect.poll(() => activeCanvasOf(runtime).getState().cards).toHaveLength(1);
    const mergedTab = target.querySelector(`[data-tab-id="${String(leftTab?.id)}"]`);
    expect(animationsOn(mergedTab).map((each) => each.keyframes)).toEqual([
      [{ opacity: 0 }, { opacity: 1 }],
    ]);
    const ring = getComputedStyle(target, '::after');
    expect(ring.transitionProperty).toBe('opacity');
    expect(ring.transitionDuration).toBe('0.2s');
    const header = getComputedStyle(headerOf(right), '::before');
    expect(header.transitionProperty).toBe('opacity');
    // 目标卡原来就在、没新出现：不播出现动画
    expect(animationsOn(innerOf(right))).toEqual([]);
  });

  test('减少动态效果：小条原地淡出，不飞', async () => {
    preferReducedMotion();
    const { left, right } = await renderTwoCards();
    const to = await armMergeIntoRight(left, right);
    const animationsOn = recordAnimations();
    releasePointer(to);
    const [flight] = animationsOn(document.querySelector('[data-merge-flyer]'));
    const keyframes = flight?.keyframes ?? [];
    expect(keyframes.map((frame) => frame.opacity)).toEqual([1, 0]);
    expect(keyframes[0]?.transform).toBe(keyframes[1]?.transform);
  });

  test('叠放松手：卡就停在松手时的地方，不跳、不另播动画', async () => {
    const { runtime, left, right } = await renderTwoCards();
    const body = cardElement(right).querySelector('[data-card-body]');
    if (body === null) {
      throw new Error('右边那张没有内容区');
    }
    const from = headerOf(left).getBoundingClientRect();
    const to = centerOf(body);
    pressAndDrag(headerOf(left), { x: from.left + 8, y: from.top + from.height / 2 }, to);
    const before = cardElement(left).getBoundingClientRect();
    const animationsOn = recordAnimations();
    releasePointer(to);
    await expect.poll(() => cardStateOf(runtime, left).rect).not.toEqual(LEFT_CARD);
    const after = cardElement(left).getBoundingClientRect();
    expect(after.left).toBeCloseTo(before.left, 0);
    expect(after.top).toBeCloseTo(before.top, 0);
    expect(animationsOn(innerOf(left))).toEqual([]);
    expect(cardStateOf(runtime, right).rect).toEqual(RIGHT_CARD);
  });
});
