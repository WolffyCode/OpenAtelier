import { describe, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { renderInWorkbench } from '../testing.tsx';
import { Rail } from './rail.tsx';
import {
  activeCanvasNameOf,
  addCanvas,
  canvasNamesOf,
  railButton,
  renderRail,
} from './rail-testing.tsx';
import styles from './rail.module.css';

const OUTSIDE_CLASS = 'outside';

function railElement(): Element {
  return page.getByRole('navigation', { name: '画布列表' }).element();
}

function highlightLineOf(element: Element): string {
  return getComputedStyle(element, '::before').content;
}

describe('图标栏的样子', () => {
  test('首次打开时只有一张「画布 1」和「+」，「画布 1」是当前画布并带着左边的亮线', async () => {
    const runtime = await renderRail();
    expect(canvasNamesOf(runtime)).toEqual(['画布 1']);
    const buttons = page.getByRole('navigation').getByRole('button').elements();
    expect(buttons.map((button) => button.getAttribute('aria-label'))).toEqual([
      '画布 1',
      '新建画布',
    ]);
    await expect.element(railButton('画布 1')).toHaveAttribute('aria-current', 'true');
    expect(highlightLineOf(railButton('画布 1').element())).not.toBe('none');
    expect(highlightLineOf(railButton('新建画布').element())).toBe('none');
  });

  test('设置图标不是按钮、读屏看不到它，点它没有任何反应', async () => {
    const runtime = await renderRail();
    const stateBefore = runtime.canvasList.getState();
    const settings = railElement().querySelector(`.${styles.settings ?? ''}`);
    if (!(settings instanceof HTMLDivElement)) {
      throw new Error('没找到设置图标');
    }
    expect(settings.getAttribute('aria-hidden')).toBe('true');
    expect(page.getByRole('button', { name: '设置' }).elements()).toHaveLength(0);
    expect(getComputedStyle(settings).pointerEvents).toBe('none');
    await userEvent.click(settings, { force: true });
    expect(runtime.canvasList.getState()).toBe(stateBefore);
    expect(page.getByRole('dialog').elements()).toHaveLength(0);
    expect(page.getByRole('menu').elements()).toHaveLength(0);
  });

  test('图标栏里只有画布、「+」和设置，没有别的图标', async () => {
    await renderRail();
    const icons = [...railElement().querySelectorAll('svg')];
    const holders = icons.map((icon) => icon.parentElement);
    expect(holders).toEqual([
      railButton('画布 1').element(),
      railButton('新建画布').element(),
      railElement().querySelector(`.${styles.settings ?? ''}`),
    ]);
  });

  test('外面给的 className 加在图标栏上，原来的样式还在', async () => {
    const { runtime, container, unmount } = await renderInWorkbench(
      <Rail className={OUTSIDE_CLASS} />,
    );
    const nav = container.querySelector('nav');
    expect(nav?.classList.contains(OUTSIDE_CLASS)).toBe(true);
    expect(nav?.classList.contains(styles.rail ?? '')).toBe(true);
    await unmount();
    await runtime.dispose();
  });

  test('在图标栏空白处右键不弹浏览器自己的菜单', async () => {
    await renderRail();
    const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    railElement().dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });
});

describe('切换画布', () => {
  test('点另一张画布的图标就切过去，高亮跟着换', async () => {
    const runtime = await renderRail();
    await addCanvas(runtime, { name: '设计' });
    await expect.element(railButton('设计')).toHaveAttribute('aria-current', 'true');
    await userEvent.click(railButton('画布 1'));
    expect(activeCanvasNameOf(runtime)).toBe('画布 1');
    await expect.element(railButton('画布 1')).toHaveAttribute('aria-current', 'true');
    await expect.element(railButton('设计')).toHaveAttribute('aria-current', 'false');
    expect(highlightLineOf(railButton('设计').element())).toBe('none');
  });

  test('点已经是当前的画布不发命令', async () => {
    const runtime = await renderRail();
    const dispatch = vi.spyOn(runtime.canvasList, 'dispatch');
    await userEvent.click(railButton('画布 1'));
    expect(dispatch).not.toHaveBeenCalled();
  });

  test('切换失败时在底部提示原因', async () => {
    const runtime = await renderRail();
    await addCanvas(runtime, { name: '设计' });
    vi.spyOn(runtime.canvasList, 'dispatch').mockRejectedValueOnce(new Error('画布坏了'));
    await userEvent.click(railButton('画布 1'));
    await expect.element(page.getByRole('status')).toHaveTextContent('操作没成功：画布坏了');
    expect(activeCanvasNameOf(runtime)).toBe('设计');
  });
});

describe('悬停提示', () => {
  test('悬停画布图标时右边浮出画布名字，移开就消失', async () => {
    const runtime = await renderRail();
    await addCanvas(runtime, { name: '接口调试' });
    await userEvent.hover(railButton('接口调试'));
    const tip = page.getByRole('tooltip');
    await expect.element(tip).toHaveTextContent('接口调试');
    const buttonBox = railButton('接口调试').element().getBoundingClientRect();
    const tipBox = tip.element().getBoundingClientRect();
    expect(tipBox.left).toBeGreaterThan(buttonBox.right);
    expect(tipBox.top + tipBox.height / 2).toBeCloseTo(buttonBox.top + buttonBox.height / 2, 0);
    await userEvent.unhover(railButton('接口调试'));
    await expect.element(tip).not.toBeInTheDocument();
  });

  test('悬停「+」时提示「新建画布」', async () => {
    await renderRail();
    await userEvent.hover(railButton('新建画布'));
    await expect.element(page.getByRole('tooltip')).toHaveTextContent('新建画布');
  });

  test('右键画布图标时收起悬停提示', async () => {
    await renderRail();
    await userEvent.hover(railButton('画布 1'));
    await expect.element(page.getByRole('tooltip')).toBeInTheDocument();
    await userEvent.click(railButton('画布 1'), { button: 'right' });
    await expect.element(page.getByRole('menu')).toBeInTheDocument();
    await expect.element(page.getByRole('tooltip')).not.toBeInTheDocument();
  });
});
