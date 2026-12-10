import '@openatelier/ui/theme.css';
import { zoomAfter, type Camera } from '@openatelier/client-core';
import type { CardId } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { centerOf, firePointer, pressAndDrag, releasePointer } from '../pointer-testing.ts';
import {
  activeCanvasOf,
  cameraOnScreen,
  canvasArea,
  cardElement,
  cardLocator,
  cardRectOf,
  placeCard,
  renderWorkbench,
} from '../testing.tsx';

const CARD = { x: 40, y: 40, w: 300, h: 240 };
const newCardMenu = page.getByRole('menu', { name: '新增卡片' });

function tierOnScreen(): string | undefined {
  return canvasArea().dataset.zoomTier;
}

function bodyOf(cardId: CardId): HTMLElement {
  const body = cardElement(cardId).querySelector<HTMLElement>('[data-card-body]');
  if (body === null) {
    throw new Error('卡上没有内容区');
  }
  return body;
}

function headerOf(cardId: CardId): HTMLElement {
  const header = cardElement(cardId).querySelector<HTMLElement>('[data-card-header]');
  if (header === null) {
    throw new Error('卡上没有标题栏');
  }
  return header;
}

function summaryOf(cardId: CardId): HTMLElement | null {
  return cardElement(cardId).querySelector<HTMLElement>(`[data-card-summary="${cardId}"]`);
}

async function zoomTo(
  runtime: Awaited<ReturnType<typeof renderWorkbench>>['runtime'],
  zoom: number,
): Promise<void> {
  const camera: Camera = { x: 0, y: 0, zoom };
  await activeCanvasOf(runtime).dispatch('setCamera', { camera });
  await expect.poll(() => cameraOnScreen().zoom).toBe(zoom);
}

function fireMouse(type: 'dblclick' | 'contextmenu', target: Element): MouseEvent {
  const box = target.getBoundingClientRect();
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: box.left + box.width / 2,
    clientY: box.top + box.height / 2,
  });
  target.dispatchEvent(event);
  return event;
}

describe('缩放的三档（需求 0189、0217）', () => {
  test('≥ 50% 照常：卡里的内容接鼠标，没有摘要面', async () => {
    const { runtime } = await renderWorkbench();
    const cardId = await placeCard(runtime, CARD);
    await zoomTo(runtime, 0.5);
    expect(tierOnScreen()).toBe('full');
    expect(getComputedStyle(bodyOf(cardId)).pointerEvents).toBe('auto');
    expect(summaryOf(cardId)).toBeNull();
  });

  test('缩小前光标在卡里：缩到缩略档以后焦点挪到卡框上（需求 0189）；本来就不在卡里的不动', async () => {
    const { runtime } = await renderWorkbench();
    const cardId = await placeCard(runtime, CARD);
    const textbox = cardLocator(cardId).getByRole('textbox');
    await userEvent.fill(textbox, '原样');
    expect(document.activeElement).toBe(textbox.element());
    await zoomTo(runtime, 0.45);
    expect(tierOnScreen()).toBe('glance');
    await expect.poll(() => document.activeElement).toBe(cardElement(cardId));
    // 焦点不在卡里（在页面上）时缩小：不去抢焦点
    await zoomTo(runtime, 1);
    cardElement(cardId).blur();
    await zoomTo(runtime, 0.2);
    expect(document.activeElement).toBe(document.body);
  });

  test('30%～50% 缩略：内容照常画但不接鼠标；按住卡里面拖是挪整张卡，挪的是屏幕距离除以缩放', async () => {
    const { runtime } = await renderWorkbench();
    const cardId = await placeCard(runtime, CARD);
    await zoomTo(runtime, 0.4);
    expect(tierOnScreen()).toBe('glance');
    const body = bodyOf(cardId);
    expect(getComputedStyle(body).pointerEvents).toBe('none');
    expect(getComputedStyle(body).contentVisibility).toBe('visible');
    const from = centerOf(body);
    pressAndDrag(body, from, { x: from.x + 40, y: from.y + 20 });
    await expect.poll(() => cardElement(cardId).getAttribute('data-lifted')).toBe('true');
    releasePointer({ x: from.x + 40, y: from.y + 20 });
    await expect.poll(() => cardRectOf(runtime, cardId)).toMatchObject({ x: 140, y: 90 });
    expect(cardElement(cardId).getAttribute('data-focused')).toBe('true');
  });

  test('缩略档按着 ⌘ 拖卡身：平移画布，不挪卡（需求 0217）', async () => {
    const { runtime } = await renderWorkbench();
    const cardId = await placeCard(runtime, CARD);
    await zoomTo(runtime, 0.4);
    const body = bodyOf(cardId);
    const from = centerOf(body);
    const to = { x: from.x + 40, y: from.y + 20 };
    const cameraBefore = cameraOnScreen();
    firePointer('pointerdown', body, { ...from, isModifierHeld: true });
    firePointer('pointermove', window, { x: from.x, y: from.y + 6, isModifierHeld: true });
    firePointer('pointermove', window, { ...to, isModifierHeld: true });
    releasePointer(to);
    expect(cameraOnScreen().x).toBeCloseTo(cameraBefore.x - 40 / 0.4, 0);
    expect(cardRectOf(runtime, cardId)).toEqual(CARD);
  });

  test('缩略档按住页签拖：挪的是整张卡，不是把页签拖出来', async () => {
    const { runtime } = await renderWorkbench();
    const cardId = await placeCard(runtime, CARD);
    await zoomTo(runtime, 0.4);
    const header = headerOf(cardId);
    const from = centerOf(header);
    pressAndDrag(header, from, { x: from.x + 30, y: from.y });
    releasePointer({ x: from.x + 30, y: from.y });
    await expect.poll(() => cardRectOf(runtime, cardId).x).toBe(CARD.x + 75);
    expect(activeCanvasOf(runtime).getState().cards).toHaveLength(1);
  });

  test('缩略档双击卡：镜头飞回 100%，卡放得下就停在画布区正中', async () => {
    const { runtime } = await renderWorkbench();
    const cardId = await placeCard(runtime, CARD);
    await zoomTo(runtime, 0.4);
    fireMouse('dblclick', bodyOf(cardId));
    await expect.poll(() => cameraOnScreen().zoom, { timeout: 2000 }).toBe(1);
    expect(activeCanvasOf(runtime).getState().maximizedCardId).toBeNull();
    const area = canvasArea().getBoundingClientRect();
    const card = cardElement(cardId).getBoundingClientRect();
    expect(card.left + card.width / 2).toBeCloseTo(area.left + area.width / 2, 0);
    expect(card.top + card.height / 2).toBeCloseTo(area.top + area.height / 2, 0);
  });

  test('镜头飞回 100% 的半路按 ⌘-：飞行停下，从半路那个比例缩一档，不再飞回 100%（需求 0189）', async () => {
    const { runtime } = await renderWorkbench();
    const cardId = await placeCard(runtime, CARD);
    await zoomTo(runtime, 0.4);
    fireMouse('dblclick', bodyOf(cardId));
    await expect.poll(() => cameraOnScreen().zoom).toBeGreaterThan(0.6);
    const midway = cameraOnScreen().zoom;
    expect(midway).toBeLessThan(1);
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: '-', code: 'Minus', metaKey: true, bubbles: true }),
    );
    const zoomed = cameraOnScreen().zoom;
    expect(zoomed).toBe(zoomAfter('zoomOut', midway));
    // 飞一趟最长 560 毫秒：等过了这么久，比例还停在按键那一下
    await new Promise((resolve) => {
      setTimeout(resolve, 700);
    });
    expect(cameraOnScreen().zoom).toBe(zoomed);
  });

  test('缩略档在卡里面点右键：出当前页签的菜单，不出「新增卡片」', async () => {
    const { runtime } = await renderWorkbench();
    const cardId = await placeCard(runtime, CARD);
    await zoomTo(runtime, 0.4);
    const event = fireMouse('contextmenu', bodyOf(cardId));
    expect(event.defaultPrevented).toBe(true);
    await expect.element(page.getByRole('menuitem', { name: /^新增页签/u })).toBeInTheDocument();
    expect(newCardMenu.elements()).toHaveLength(0);
  });

  test('< 30% 摘要：标题栏藏起来、内容不画（实例还在），盖上摘要面：页签名、未保存的点、类型名', async () => {
    const { runtime } = await renderWorkbench();
    const cardId = await placeCard(runtime, CARD);
    await userEvent.fill(cardLocator(cardId).getByRole('textbox'), '周报草稿');
    await zoomTo(runtime, 0.2);
    expect(tierOnScreen()).toBe('summary');
    await expect.poll(() => summaryOf(cardId)).not.toBeNull();
    const summary = summaryOf(cardId);
    expect(summary?.textContent).toContain('周报草稿');
    expect(summary?.textContent).toContain('便签');
    // 未保存的点是一张「图」，读屏会读出「没保存」
    expect(summary?.querySelector('[role="img"][aria-label="没保存"]')).not.toBeNull();
    expect(getComputedStyle(headerOf(cardId)).visibility).toBe('hidden');
    expect(getComputedStyle(bodyOf(cardId)).contentVisibility).toBe('hidden');
    // 内容的实例没卸：回到 100% 字还在
    await zoomTo(runtime, 1);
    await expect.poll(() => summaryOf(cardId)).toBeNull();
    await expect.element(cardLocator(cardId).getByRole('textbox')).toHaveValue('周报草稿');
  });

  test('摘要面的字按屏幕大小画：缩到 10% 名字在屏幕上跟 20% 时一样大', async () => {
    const { runtime } = await renderWorkbench();
    const cardId = await placeCard(runtime, CARD);
    await zoomTo(runtime, 0.2);
    await expect.poll(() => summaryOf(cardId)).not.toBeNull();
    const nameAt20 = summaryOf(cardId)?.children[1]?.getBoundingClientRect().height;
    await zoomTo(runtime, 0.1);
    await expect
      .poll(() => summaryOf(cardId)?.children[1]?.getBoundingClientRect().height)
      .toBeCloseTo(nameAt20 ?? 0, 0);
  });

  test('换档带迟滞：缩到 29% 进摘要，放大到 32% 还是摘要，过了 33% 才回缩略', async () => {
    const { runtime } = await renderWorkbench();
    await placeCard(runtime, CARD);
    await zoomTo(runtime, 0.29);
    expect(tierOnScreen()).toBe('summary');
    await zoomTo(runtime, 0.32);
    expect(tierOnScreen()).toBe('summary');
    await zoomTo(runtime, 0.34);
    expect(tierOnScreen()).toBe('glance');
    await zoomTo(runtime, 0.52);
    expect(tierOnScreen()).toBe('glance');
    await zoomTo(runtime, 0.54);
    expect(tierOnScreen()).toBe('full');
  });

  test('放大着一张卡时照常用：缩着的画布上放大的那张卡里的内容照样接鼠标，没有摘要面', async () => {
    const { runtime } = await renderWorkbench();
    const cardId = await placeCard(runtime, CARD);
    await zoomTo(runtime, 0.2);
    await activeCanvasOf(runtime).dispatch('maximizeCard', { cardId });
    await expect.poll(() => cardElement(cardId).getAttribute('data-maximized')).toBe('true');
    expect(summaryOf(cardId)).toBeNull();
    expect(getComputedStyle(bodyOf(cardId)).pointerEvents).toBe('auto');
    expect(getComputedStyle(bodyOf(cardId)).contentVisibility).toBe('visible');
  });
});
