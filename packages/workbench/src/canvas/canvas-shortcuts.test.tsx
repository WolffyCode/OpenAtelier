import '@openatelier/ui/theme.css';
import {
  CARD_GAP,
  cardPixelSize,
  rectsOverlap,
  type WorldRect,
  type WorkbenchRuntime,
} from '@openatelier/client-core';
import type { CanvasId, CardId, TabId } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import {
  activeCanvasIdOf,
  activeCanvasOf,
  cameraOnScreen,
  canvasArea,
  cardElement,
  cardLocator,
  cardRectOf,
  cardStateOf,
  placeCard,
  provideTestSettings,
  renderWorkbench,
  TEST_GRID,
  testNote,
} from '../testing.tsx';
import { safeModeOf } from '../workbench-providers.tsx';
import { COUNTER_LABEL, registerTestCards, testCounter } from '../test-cards.tsx';
import { shortcutPopupProps } from '@openatelier/ui';

const LEFT: WorldRect = { x: 12, y: 12, w: 228, h: 308 };
const NEXT_TO_LEFT: WorldRect = { x: 252, y: 12, w: 228, h: 308 };
const BLANK_PX = cardPixelSize({ w: 8, h: 8 }, { w: TEST_GRID.colPx, h: TEST_GRID.rowPx });
const META_D = '{Meta>}d{/Meta}';
const META_SHIFT_W = '{Meta>}{Shift>}w{/Shift}{/Meta}';
const META_SHIFT_T = '{Meta>}{Shift>}t{/Shift}{/Meta}';
const NOTE_TAB = { kind: 'content', component: testNote.cardType.component, params: {} } as const;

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

/** 在卡里再加一个便签页签，返回它的 id。 */
async function addNoteTab(runtime: WorkbenchRuntime, cardId: CardId): Promise<TabId> {
  const { tabId } = await activeCanvasOf(runtime).dispatch('addTab', { cardId, tab: NOTE_TAB });
  return tabId;
}

/** 卡里的第一个页签，并把它设成当前页签。 */
async function activateFirstTab(runtime: WorkbenchRuntime, cardId: CardId): Promise<TabId> {
  const [first] = cardStateOf(runtime, cardId).tabs;
  if (first === undefined) {
    throw new Error(`卡 ${cardId} 里没有页签`);
  }
  await activeCanvasOf(runtime).dispatch('activateTab', { tabId: first.id });
  return first.id;
}

function canvasIdsOf(runtime: WorkbenchRuntime): CanvasId[] {
  return runtime.canvasList.getState().canvases.map((canvas) => canvas.id);
}

describe('外壳的快捷键：重开、关整张卡、切页签、切画布（需求 0198）', () => {
  test('⇧⌘W 关掉整张焦点卡；⇧⌘T 把它开回原来的位置，排在最上面，镜头和焦点都给它', async () => {
    const { runtime } = await renderWorkbench();
    const left = await placeCard(runtime, LEFT);
    const right = await placeCard(runtime, NEXT_TO_LEFT);
    await addNoteTab(runtime, left);
    await focus(left);
    await userEvent.keyboard(META_SHIFT_W);
    await expect.poll(() => cardIdsOf(runtime)).toEqual([right]);
    await userEvent.keyboard(META_SHIFT_T);
    await expect.poll(() => cardIdsOf(runtime)).toContain(left);
    expect(cardStateOf(runtime, left).rect).toEqual(LEFT);
    expect(cardStateOf(runtime, left).tabs).toHaveLength(2);
    expect(cardStateOf(runtime, left).z).toBeGreaterThan(cardStateOf(runtime, right).z);
    await expect.poll(() => isFocused(left)).toBe(true);
  });

  test('⌘W 关掉的页签，⇧⌘T 插回原来那张卡的原位置并切过去；连按倒着一个个开回来', async () => {
    const { runtime } = await renderWorkbench();
    const left = await placeCard(runtime, LEFT);
    await addNoteTab(runtime, left);
    await addNoteTab(runtime, left);
    await activateFirstTab(runtime, left);
    await focus(left);
    await userEvent.keyboard('{Meta>}w{/Meta}');
    await expect.poll(() => cardStateOf(runtime, left).tabs).toHaveLength(2);
    await userEvent.keyboard('{Meta>}w{/Meta}');
    await expect.poll(() => cardStateOf(runtime, left).tabs).toHaveLength(1);
    const survivor = cardStateOf(runtime, left).tabs[0]?.id;
    await userEvent.keyboard(META_SHIFT_T);
    await expect.poll(() => cardStateOf(runtime, left).tabs).toHaveLength(2);
    expect(cardStateOf(runtime, left).tabs[0]?.id).not.toBe(survivor);
    expect(cardStateOf(runtime, left).activeTabId).toBe(cardStateOf(runtime, left).tabs[0]?.id);
    await userEvent.keyboard(META_SHIFT_T);
    await expect.poll(() => cardStateOf(runtime, left).tabs).toHaveLength(3);
    await userEvent.keyboard(META_SHIFT_T);
    expect(cardStateOf(runtime, left).tabs).toHaveLength(3);
  });

  test('没有焦点卡时 ⇧⌘W 不做事', async () => {
    const { runtime } = await renderWorkbench();
    const left = await placeCard(runtime, LEFT);
    await userEvent.keyboard(META_SHIFT_W);
    expect(cardIdsOf(runtime)).toEqual([left]);
  });

  test('⌃Tab、⌃⇧Tab 在焦点卡的页签里转圈，到头了绕回来；光标在文字框里也能切', async () => {
    const { runtime } = await renderWorkbench();
    const left = await placeCard(runtime, LEFT);
    const second = await addNoteTab(runtime, left);
    const third = await addNoteTab(runtime, left);
    const first = await activateFirstTab(runtime, left);
    await focus(left);
    const activeTab = (): TabId => cardStateOf(runtime, left).activeTabId;
    await userEvent.keyboard('{Control>}{Tab}{/Control}');
    await expect.poll(activeTab).toBe(second);
    await userEvent.keyboard('{Control>}{Tab}{/Control}');
    await expect.poll(activeTab).toBe(third);
    await userEvent.keyboard('{Control>}{Tab}{/Control}');
    await expect.poll(activeTab).toBe(first);
    await userEvent.keyboard('{Control>}{Shift>}{Tab}{/Shift}{/Control}');
    await expect.poll(activeTab).toBe(third);
  });

  test('⌘1…⌘8 切到第几张画布，⌘9 最后一张，没有那一张不做事；设置开着时截下、不切画布', async () => {
    const { runtime } = await renderWorkbench();
    const settings = provideTestSettings(runtime);
    await runtime.canvasList.dispatch('createCanvas', { name: '第二张', icon: 'code' });
    await runtime.canvasList.dispatch('createCanvas', { name: '第三张', icon: 'code' });
    const [first, second, third] = canvasIdsOf(runtime);
    const activeCanvas = (): CanvasId | null => runtime.canvasList.getState().activeCanvasId;
    await userEvent.keyboard('{Meta>}1{/Meta}');
    await expect.poll(activeCanvas).toBe(first);
    await userEvent.keyboard('{Meta>}9{/Meta}');
    await expect.poll(activeCanvas).toBe(third);
    await userEvent.keyboard('{Meta>}2{/Meta}');
    await expect.poll(activeCanvas).toBe(second);
    // 停在第二张再按 ⌘5：没有第五张就不动，不会夹到最后一张
    await userEvent.keyboard('{Meta>}5{/Meta}');
    expect(activeCanvas()).toBe(second);
    settings.toggle();
    await expect.element(page.getByRole('region', { name: '设置' })).toBeVisible();
    const isIntercepted = dispatchMetaD({ key: '1', code: 'Digit1' });
    expect(isIntercepted).toBe(true);
    expect(activeCanvas()).toBe(second);
    expect(settings.isOpen()).toBe(true);
  });
});

describe('盖着画布时截下画布的键（0283 一审 S1、合前审核 P1）', () => {
  test('安全模式页开着：⌘D、⌘= 截下、不落到整页，画布上不多卡、不缩放', async () => {
    const { runtime } = await renderWorkbench();
    await placeCard(runtime, LEFT);
    const before = cardIdsOf(runtime);
    const zoomBefore = cameraOnScreen().zoom;
    safeModeOf(runtime).open('requested');
    await expect.element(page.getByRole('dialog', { name: '安全模式' })).toBeVisible();
    expect(dispatchMetaD()).toBe(true);
    expect(dispatchMetaD({ key: '=', code: 'Equal' })).toBe(true);
    expect(cardIdsOf(runtime)).toEqual(before);
    expect(cameraOnScreen().zoom).toBe(zoomBefore);
  });
});

describe('设置开着、关上时的画布（需求 0048；0269 起设置是插件，这里用假设置入口）', () => {
  test('一张画布都没有时也能打开设置，关上回来还是「还没有画布」', async () => {
    const { runtime } = await renderWorkbench();
    const settings = provideTestSettings(runtime);
    await runtime.canvasList.dispatch('deleteCanvas', { canvasId: activeCanvasIdOf(runtime) });
    await userEvent.keyboard('{Meta>},{/Meta}');
    await expect.element(page.getByRole('region', { name: '设置' })).toBeVisible();
    await userEvent.keyboard('{Meta>},{/Meta}');
    expect(settings.isOpen()).toBe(false);
    await expect.element(page.getByText('还没有画布')).toBeVisible();
  });

  test('回到画布时镜头一个像素不差，卡里没发的字都在，焦点还在那张卡上', async () => {
    const { runtime } = await renderWorkbench();
    provideTestSettings(runtime);
    const cardId = await placeCard(runtime, { x: 132, y: 12, w: 228, h: 308 });
    await placeCard(runtime, { x: 1212, y: 12, w: 228, h: 308 });
    await userEvent.click(cardLocator(cardId).getByRole('textbox'));
    await userEvent.keyboard('还没发的字');
    // 指针在选中的卡的内容上，滚轮归内容：在空白处滚，画布才平移
    const panned = { deltaX: 47, deltaY: 13 };
    canvasArea().dispatchEvent(
      new WheelEvent('wheel', { bubbles: true, cancelable: true, ...panned }),
    );
    expect(cameraOnScreen()).toMatchObject({ x: 47, y: 13 });
    await userEvent.keyboard('{Meta>},{/Meta}');
    await expect.element(page.getByRole('region', { name: '设置' })).toBeVisible();
    await userEvent.keyboard('{Meta>},{/Meta}');
    await expect.element(cardLocator(cardId).getByRole('textbox')).toHaveValue('还没发的字');
    expect(cameraOnScreen()).toMatchObject({ x: 47, y: 13 });
    await expect.poll(() => document.activeElement).toBe(cardElement(cardId));
  });

  test('设置开着时按 Esc，放大的卡不跟着还原：盖着画布时 Esc 不归画布；关上设置再按才还原', async () => {
    const { runtime } = await renderWorkbench();
    const settings = provideTestSettings(runtime);
    const cardId = await placeCard(runtime, LEFT);
    await activeCanvasOf(runtime).dispatch('maximizeCard', { cardId });
    await expect.poll(() => activeCanvasOf(runtime).getState().maximizedCardId).toBe(cardId);
    settings.toggle();
    await expect.element(page.getByRole('region', { name: '设置' })).toBeVisible();
    await userEvent.keyboard('{Escape}');
    expect(activeCanvasOf(runtime).getState().maximizedCardId).toBe(cardId);
    settings.toggle();
    await expect.element(page.getByRole('region', { name: '设置' })).not.toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    await expect.poll(() => activeCanvasOf(runtime).getState().maximizedCardId).toBeNull();
  });

  test('设置开着时插件登记的全局快捷键也截下、不做事（需求 0089）', async () => {
    const { runtime } = await renderWorkbench();
    provideTestSettings(runtime).toggle();
    await expect.element(page.getByRole('region', { name: '设置' })).toBeVisible();
    const presses: string[] = [];
    runtime.shortcuts.register({
      id: 'openatelier.files/quick-open',
      title: '快速打开文件',
      keys: ['Meta+P'],
      run: () => {
        presses.push('quick-open');
      },
    });
    expect(dispatchMetaD({ key: 'p', code: 'KeyP' })).toBe(true);
    expect(presses).toEqual([]);
  });
});
