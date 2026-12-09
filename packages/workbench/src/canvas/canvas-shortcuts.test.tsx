import '@openatelier/ui/theme.css';
import {
  CARD_GAP,
  cardPixelSize,
  rectsOverlap,
  type WorldRect,
  type WorkbenchRuntime,
} from '@openatelier/client-core';
import type { CardId } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import {
  activeCanvasOf,
  canvasArea,
  cardElement,
  cardLocator,
  cardRectOf,
  cardStateOf,
  placeCard,
  renderWorkbench,
  TEST_GRID,
} from '../testing.tsx';
import { COUNTER_LABEL, registerTestCards, testCounter } from '../test-cards.tsx';
import { shortcutPopupProps } from '@openatelier/ui';

const LEFT: WorldRect = { x: 12, y: 12, w: 228, h: 308 };
const NEXT_TO_LEFT: WorldRect = { x: 252, y: 12, w: 228, h: 308 };
const BLANK_PX = cardPixelSize({ w: 8, h: 8 }, { w: TEST_GRID.colPx, h: TEST_GRID.rowPx });
const META_D = '{Meta>}d{/Meta}';

function cardIdsOf(runtime: WorkbenchRuntime): CardId[] {
  return activeCanvasOf(runtime)
    .getState()
    .cards.map((card) => card.id);
}

/** 等新建出来一张卡，返回它的 id。 */
async function newCardAfter(runtime: WorkbenchRuntime, before: readonly CardId[]): Promise<CardId> {
  await expect.poll(() => cardIdsOf(runtime).length).toBe(before.length + 1);
  const created = cardIdsOf(runtime).find((cardId) => !before.includes(cardId));
  if (created === undefined) {
    throw new Error('没有新建出卡片');
  }
  return created;
}

/** 点一下卡里的便签框：它成了焦点卡。 */
async function focus(cardId: CardId): Promise<void> {
  await userEvent.click(cardLocator(cardId).getByRole('textbox'));
}

function isFocused(cardId: CardId): boolean {
  return cardElement(cardId).getAttribute('data-focused') === 'true';
}

/** 在窗口上发一个 ⌘D 的 keydown，返回它有没有被截下。 */
function dispatchMetaD(init: KeyboardEventInit = {}): boolean {
  const event = new KeyboardEvent('keydown', {
    key: 'd',
    code: 'KeyD',
    metaKey: true,
    bubbles: true,
    cancelable: true,
    ...init,
  });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

describe('外壳的快捷键：新建卡（需求 0025）', () => {
  test('⌘D：在焦点卡右边找空位放一张空白卡，挡路的卡跳过去接着找、谁都不挤；新卡成了焦点卡，键盘焦点也在它上面（需求 0186）', async () => {
    const { runtime } = await renderWorkbench();
    const left = await placeCard(runtime, LEFT);
    const right = await placeCard(runtime, NEXT_TO_LEFT);
    await focus(left);
    const before = cardIdsOf(runtime);
    await userEvent.keyboard(META_D);
    const created = await newCardAfter(runtime, before);
    const besideRight = NEXT_TO_LEFT.x + NEXT_TO_LEFT.w + CARD_GAP;
    expect(cardRectOf(runtime, created)).toEqual({ x: besideRight, y: LEFT.y, ...BLANK_PX });
    expect(cardRectOf(runtime, right)).toEqual(NEXT_TO_LEFT);
    await expect.poll(() => isFocused(created)).toBe(true);
    await expect.poll(() => document.activeElement).toBe(cardElement(created));
  });

  test('⇧⌘D：放在焦点卡下面，左边对齐，隔一个缝（需求 0186）', async () => {
    const { runtime } = await renderWorkbench();
    const short = await placeCard(runtime, LEFT);
    await focus(short);
    const before = cardIdsOf(runtime);
    await userEvent.keyboard('{Shift>}{Meta>}d{/Meta}{/Shift}');
    const below = await newCardAfter(runtime, before);
    const underneath = LEFT.y + LEFT.h + CARD_GAP;
    expect(cardRectOf(runtime, below)).toEqual({ x: LEFT.x, y: underneath, ...BLANK_PX });
  });

  test('没有焦点卡时 ⌘D 在眼前这一屏找空位放，不压着别的卡', async () => {
    const { runtime } = await renderWorkbench();
    await placeCard(runtime, LEFT);
    const before = cardIdsOf(runtime);
    await userEvent.keyboard(META_D);
    const created = await newCardAfter(runtime, before);
    const rect = cardRectOf(runtime, created);
    expect(rectsOverlap(rect, LEFT)).toBe(false);
    const area = canvasArea().getBoundingClientRect();
    expect(rect.x + rect.w).toBeLessThanOrEqual(area.width);
  });

  test('有放大的卡时 ⌘D 先还原，新卡不会藏在放大的卡后面', async () => {
    const { runtime } = await renderWorkbench();
    const left = await placeCard(runtime, LEFT);
    await focus(left);
    await activeCanvasOf(runtime).dispatch('maximizeCard', { cardId: left });
    const before = cardIdsOf(runtime);
    await userEvent.keyboard(META_D);
    await newCardAfter(runtime, before);
    expect(activeCanvasOf(runtime).getState().maximizedCardId).toBeNull();
  });
});

describe('外壳的快捷键：放大、换焦点、页签', () => {
  test('⇧⌘↩ 放大焦点卡，再按一次还原', async () => {
    const { runtime } = await renderWorkbench();
    const left = await placeCard(runtime, LEFT);
    await focus(left);
    await userEvent.keyboard('{Shift>}{Meta>}{Enter}{/Meta}{/Shift}');
    await expect.poll(() => activeCanvasOf(runtime).getState().maximizedCardId).toBe(left);
    await userEvent.keyboard('{Shift>}{Meta>}{Enter}{/Meta}{/Shift}');
    await expect.poll(() => activeCanvasOf(runtime).getState().maximizedCardId).toBeNull();
  });

  test('⌘] ⌘[：按从左到右的顺序换焦点卡，到头了绕回来；键盘焦点跟着过去', async () => {
    const { runtime } = await renderWorkbench();
    const first = await placeCard(runtime, LEFT);
    const third = await placeCard(runtime, { x: 552, y: 12, w: 168, h: 228 });
    const second = await placeCard(runtime, NEXT_TO_LEFT);
    await focus(first);
    await userEvent.keyboard('{Meta>}]{/Meta}');
    await expect.poll(() => isFocused(second)).toBe(true);
    expect(document.activeElement).toBe(cardElement(second));
    await userEvent.keyboard('{Meta>}]{/Meta}{Meta>}]{/Meta}');
    await expect.poll(() => isFocused(first)).toBe(true);
    await userEvent.keyboard('{Meta>}[[{/Meta}');
    await expect.poll(() => isFocused(third)).toBe(true);
  });

  test('⌘] 换到的卡排到最上面：选中就置顶，跟点一下一样（需求 0186）', async () => {
    const { runtime } = await renderWorkbench();
    const first = await placeCard(runtime, LEFT);
    // 第二张叠在第一张上面一点，后放的在上
    const second = await placeCard(runtime, { ...LEFT, x: LEFT.x + 100 });
    await focus(second);
    await userEvent.keyboard('{Meta>}]{/Meta}');
    await expect.poll(() => isFocused(first)).toBe(true);
    await expect
      .poll(() => cardStateOf(runtime, first).z)
      .toBeGreaterThan(cardStateOf(runtime, second).z);
  });

  test('⌘T 在焦点卡里加一个空白页签并切过去；⌘W 关掉当前页签', async () => {
    const { runtime } = await renderWorkbench();
    const left = await placeCard(runtime, LEFT);
    await focus(left);
    await userEvent.keyboard('{Meta>}t{/Meta}');
    await expect.poll(() => cardStateOf(runtime, left).tabs).toHaveLength(2);
    const [, added] = cardStateOf(runtime, left).tabs;
    expect(added?.kind).toBe('blank');
    expect(cardStateOf(runtime, left).activeTabId).toBe(added?.id);
    await userEvent.keyboard('{Meta>}w{/Meta}');
    await expect.poll(() => cardStateOf(runtime, left).tabs).toHaveLength(1);
  });
});

describe('先后', () => {
  test('在文字框里打字时外壳的键照样生效，打的字不受影响', async () => {
    const { runtime } = await renderWorkbench();
    const left = await placeCard(runtime, LEFT);
    const textbox = cardLocator(left).getByRole('textbox');
    await userEvent.type(textbox, 'abc');
    const before = cardIdsOf(runtime);
    await userEvent.keyboard(META_D);
    await newCardAfter(runtime, before);
    await expect.element(textbox).toHaveValue('abc');
  });

  test('开着菜单时外壳的键不做事，但照样截下，不交给浏览器', async () => {
    const { runtime } = await renderWorkbench();
    const left = await placeCard(runtime, LEFT);
    const header = cardElement(left).querySelector('[data-card-header]');
    if (header === null) {
      throw new Error('卡没有标题栏');
    }
    await userEvent.click(header, { button: 'right' });
    await expect.element(page.getByRole('menu')).toBeInTheDocument();
    const before = cardIdsOf(runtime);
    expect(dispatchMetaD()).toBe(true);
    expect(cardIdsOf(runtime)).toEqual(before);
  });

  test('输入法正在组字时按的键不算快捷键', async () => {
    const { runtime } = await renderWorkbench();
    const before = cardIdsOf(runtime);
    expect(dispatchMetaD({ isComposing: true })).toBe(false);
    expect(cardIdsOf(runtime)).toEqual(before);
  });
});

describe('快捷键模型：里层优先、弹层、改键（需求 0045）', () => {
  test('焦点卡的组件声明了外壳的键：按下时归组件，外壳不再关页签', async () => {
    const { runtime } = await renderWorkbench();
    registerTestCards(runtime);
    const counter = await placeCard(runtime, LEFT, testCounter.cardType.id);
    const output = cardLocator(counter).getByLabelText(COUNTER_LABEL);
    await userEvent.click(output);
    await userEvent.keyboard('++');
    await expect.element(output).toHaveTextContent('2');
    await userEvent.keyboard('{Meta>}w{/Meta}');
    await expect.element(output).toHaveTextContent('0');
    expect(cardStateOf(runtime, counter).tabs).toHaveLength(1);
  });

  test('焦点在页签里标了弹层的元素里：外壳的键截下、不做事', async () => {
    const { runtime } = await renderWorkbench();
    const left = await placeCard(runtime, LEFT);
    const popup = cardElement(left).appendChild(document.createElement('div'));
    Object.entries(shortcutPopupProps).forEach(([name, value]) =>
      popup.setAttribute(name, String(value)),
    );
    const inside = popup.appendChild(document.createElement('button'));
    inside.focus();
    const before = cardIdsOf(runtime);
    const event = new KeyboardEvent('keydown', {
      key: 'd',
      code: 'KeyD',
      metaKey: true,
      bubbles: true,
      cancelable: true,
    });
    inside.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(cardIdsOf(runtime)).toEqual(before);
    popup.remove();
  });

  test('覆盖表换了外壳的键：新键管用，旧键交回浏览器；设成「不用」的哪个键都不管用', async () => {
    const { runtime } = await renderWorkbench({
      keyboard: {
        platform: 'mac',
        overrides: { 'shell:newCardRight': ['Meta+K'], 'shell:newCardBelow': [] },
      },
    });
    const before = cardIdsOf(runtime);
    expect(dispatchMetaD()).toBe(false);
    expect(cardIdsOf(runtime)).toEqual(before);
    await userEvent.keyboard('{Meta>}k{/Meta}');
    await newCardAfter(runtime, before);
    const after = cardIdsOf(runtime);
    expect(dispatchMetaD({ shiftKey: true })).toBe(false);
    expect(cardIdsOf(runtime)).toEqual(after);
  });

  test('关页签的键改掉以后，⌘W 也截下、不做事：不落到 Mac 客户端的菜单去关窗口（需求 0052）', async () => {
    const { runtime } = await renderWorkbench({
      keyboard: { platform: 'mac', overrides: { 'shell:closeTab': ['Meta+J'] } },
    });
    const before = cardIdsOf(runtime);
    const press = new KeyboardEvent('keydown', {
      key: 'w',
      code: 'KeyW',
      metaKey: true,
      bubbles: true,
      cancelable: true,
    });
    document.body.dispatchEvent(press);
    expect(press.defaultPrevented).toBe(true);
    expect(cardIdsOf(runtime)).toEqual(before);
  });
});

/** 在窗口上发一个 ⌘P 的 keydown，返回它有没有被截下。 */
function dispatchMetaP(target: EventTarget = document.activeElement ?? window): boolean {
  const event = new KeyboardEvent('keydown', {
    key: 'p',
    code: 'KeyP',
    metaKey: true,
    bubbles: true,
    cancelable: true,
  });
  target.dispatchEvent(event);
  return event.defaultPrevented;
}

describe('插件登记的全局快捷键（需求 0089）', () => {
  const QUICK_OPEN = {
    id: 'openatelier.files/quick-open',
    title: '快速打开文件',
    keys: ['Meta+P'],
  };

  test('焦点在卡里、在画布空白处都能按；开着菜单时截下、不做事', async () => {
    const { runtime } = await renderWorkbench();
    const presses: string[] = [];
    runtime.shortcuts.register({
      ...QUICK_OPEN,
      run: () => {
        presses.push('quick-open');
      },
    });
    const left = await placeCard(runtime, LEFT);
    await focus(left);
    expect(dispatchMetaP()).toBe(true);
    expect(presses).toEqual(['quick-open']);

    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    expect(dispatchMetaP(document.body)).toBe(true);
    expect(presses).toHaveLength(2);

    const header = cardElement(left).querySelector('[data-card-header]');
    if (header === null) {
      throw new Error('卡没有标题栏');
    }
    await userEvent.click(header, { button: 'right' });
    await expect.element(page.getByRole('menu')).toBeInTheDocument();
    expect(dispatchMetaP()).toBe(true);
    expect(presses).toHaveLength(2);
  });

  test('焦点卡的组件声明了同一个键时归组件；焦点在别的卡上时归全局', async () => {
    const { runtime } = await renderWorkbench();
    registerTestCards(runtime);
    const presses: string[] = [];
    runtime.shortcuts.register({
      ...QUICK_OPEN,
      keys: ['Ctrl+0'],
      run: () => {
        presses.push('global');
      },
    });
    const counter = await placeCard(runtime, LEFT, testCounter.cardType.id);
    const plain = await placeCard(runtime, NEXT_TO_LEFT);
    const output = cardLocator(counter).getByLabelText(COUNTER_LABEL);
    await userEvent.click(output);
    await userEvent.keyboard('++');
    await userEvent.keyboard('{Control>}0{/Control}');
    await expect.element(output).toHaveTextContent('0');
    expect(presses).toEqual([]);
    await focus(plain);
    await userEvent.keyboard('{Control>}0{/Control}');
    expect(presses).toEqual(['global']);
  });

  test('用户改了键：按改过的键，原来的键交回浏览器；撤掉登记以后哪个键都不管用', async () => {
    const { runtime } = await renderWorkbench({
      keyboard: {
        platform: 'mac',
        overrides: { 'shell:openatelier.files/quick-open': ['Meta+O'] },
      },
    });
    const presses: string[] = [];
    const unregister = runtime.shortcuts.register({
      ...QUICK_OPEN,
      run: () => {
        presses.push('quick-open');
      },
    });
    expect(dispatchMetaP(document.body)).toBe(false);
    await userEvent.keyboard('{Meta>}o{/Meta}');
    expect(presses).toEqual(['quick-open']);
    await unregister();
    await userEvent.keyboard('{Meta>}o{/Meta}');
    expect(presses).toHaveLength(1);
  });
});
