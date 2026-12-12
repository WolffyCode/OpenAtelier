// 内核窗口上的三层（需求 0265）：插件挂的根在内核的树里画，每层套错误边界；面板层有人时画布整块 inert，撤掉以后焦点还回去
import '@openatelier/ui/theme.css';
import { expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { overlaysContract, useLocale } from '@openatelier/ui';
import type { ReactNode } from 'react';
import { renderWorkbench } from '../testing.tsx';

const OWNER = 'openatelier.test-layers';
const CANVAS_TEXT = '插件画的画布';
const INPUT_LABEL = '面板里的输入框';
const LOCALE_PREFIX = 'locale: ';

function BrokenRoot(): never {
  throw new Error('侧边栏画不出来');
}

function LocaleProbe(): ReactNode {
  return <p>{LOCALE_PREFIX + useLocale()}</p>;
}

// 像插件的 autoFocus 一样，提交时就把焦点挪进面板
function PanelInput(): ReactNode {
  return <input aria-label={INPUT_LABEL} ref={(input) => input?.focus()} />;
}

test('一层画不出来只换掉这一层：画布层照常画、浮岛照常在，页面不报错', async () => {
  const { runtime } = await renderWorkbench();
  runtime.windowLayers.mount('sidebar', OWNER, () => <BrokenRoot />);
  runtime.windowLayers.mount('canvas', `${OWNER}-canvas`, () => <p>{CANVAS_TEXT}</p>);
  await expect.element(page.getByText(CANVAS_TEXT)).toBeVisible();
  await expect.element(page.getByRole('toolbar', { name: '浮岛' })).toBeVisible();
});

test('插件的根跟着内核的 context 走：读到的语言是内核给的', async () => {
  const { runtime } = await renderWorkbench({ locale: 'en' });
  runtime.windowLayers.mount('panel', OWNER, () => <LocaleProbe />);
  await expect.element(page.getByText('locale: en')).toBeVisible();
});

test('面板层有人时画布整块 inert、焦点进面板；撤掉以后 inert 去掉，焦点回到挂面板之前的那个元素', async () => {
  const { runtime } = await renderWorkbench();
  const canvasButton = page.getByRole('button', { name: '画布列表' });
  canvasButton.element().focus();
  const unmount = runtime.windowLayers.mount('panel', OWNER, () => <PanelInput />);
  const input = page.getByRole('textbox', { name: INPUT_LABEL });
  await expect.element(input).toHaveFocus();
  const canvas = page.getByRole('region', { name: '画布' }).element();
  expect(canvas.closest('[inert]')).not.toBeNull();
  // 弹层服务报的「盖着」跟 inert 一致（需求 0281）
  const overlays = runtime.shellServices.kernelFacade(overlaysContract);
  expect(overlays.isCanvasCovered()).toBe(true);
  unmount();
  await expect.element(input).not.toBeInTheDocument();
  expect(canvas.closest('[inert]')).toBeNull();
  expect(overlays.isCanvasCovered()).toBe(false);
  await expect.element(canvasButton).toHaveFocus();
});
