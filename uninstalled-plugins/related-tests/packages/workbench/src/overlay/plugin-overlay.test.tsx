import { defineModel, defineOverlay, z, type Context, type ModelHandleOf } from '@openatelier/sdk';
import {
  shortcutPopupProps,
  TextInput,
  useModelState,
  webView,
  type ViewProps,
} from '@openatelier/ui';
import '@openatelier/ui/theme.css';
import type { KeyboardEvent, ReactNode } from 'react';
import { describe, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { activeCanvasOf, cardElement, placeCard, renderWorkbench } from '../testing.tsx';

const SEARCH_LABEL = '搜索';
const DONE_LABEL = '好了';
const INNER_LABEL = '弹层里的菜单项';
const PLAIN_BUTTON = 'button';
const TITLE = { 'zh-CN': '问一句', en: 'A question' };
const dialog = page.getByRole('dialog');

// 一个最小的弹层：一个搜索框（有字时按 Esc 先清空，处理了就 preventDefault，跟文件选择器一样）、一个交回结果的按钮
const askModel = defineModel({
  type: 'openatelier.test/ask',
  params: z.object({}),
  commands: {
    type: {
      input: z.object({ text: z.string() }),
      output: z.void(),
      describe: '改搜索词',
      visibility: 'internal',
      risk: 'safe',
    },
    finish: {
      input: z.object({}),
      output: z.void(),
      describe: '交回搜索词',
      visibility: 'internal',
      risk: 'safe',
    },
  },
  create(ctx: Context, _params: Record<string, never>) {
    return {
      state: { text: '' },
      commands: {
        type: ({ text }, { setState }) => setState({ text }),
        finish: (_input, { getState }) => ctx.overlays.resolve(getState().text),
      },
    };
  },
});

function AskView(props: ViewProps<ModelHandleOf<typeof askModel>>): ReactNode {
  const state = useModelState(props.model);
  const handleKeyDown = (event: KeyboardEvent): void => {
    if (event.key === 'Escape' && state.text !== '') {
      event.preventDefault();
      void props.model.dispatch('type', { text: '' });
    }
  };
  return (
    <div>
      <TextInput
        aria-label={SEARCH_LABEL}
        value={state.text}
        onKeyDown={handleKeyDown}
        onChange={(event) => void props.model.dispatch('type', { text: event.target.value })}
      />
      <button type={PLAIN_BUTTON} onClick={() => void props.model.dispatch('finish', {})}>
        {DONE_LABEL}
      </button>
      <div {...shortcutPopupProps}>
        <button type={PLAIN_BUTTON}>{INNER_LABEL}</button>
      </div>
    </div>
  );
}

const askOverlay = defineOverlay({
  model: askModel,
  result: z.string(),
  views: { web: webView(AskView) },
  title: () => TITLE,
  // 外壳的 ⌘D 是在右边新建卡；弹层开着时归弹层（里层优先，需求 0045）
  shortcuts: [{ id: 'finish', title: '交回', keys: ['Meta+D'], command: 'finish', input: {} }],
});

async function openAsk() {
  const rendered = await renderWorkbench();
  rendered.runtime.overlays.register(askOverlay);
  const pending = rendered.runtime.overlays.open(askOverlay, {});
  await expect.element(dialog).toBeVisible();
  return { ...rendered, pending };
}

describe('插件弹层的界面', () => {
  test('画在遮罩上、窗口正中，无障碍名按当前语言取，焦点挪进弹层', async () => {
    const { pending, runtime } = await openAsk();
    await expect.element(page.getByRole('dialog', { name: '问一句' })).toBeVisible();
    expect(dialog.element().getAttribute('aria-modal')).toBe('true');
    expect(dialog.element().contains(document.activeElement)).toBe(true);
    const box = dialog.element().getBoundingClientRect();
    expect(Math.abs(box.left + box.width / 2 - window.innerWidth / 2)).toBeLessThanOrEqual(1);
    await userEvent.click(page.getByRole('button', { name: DONE_LABEL }));
    await expect(pending).resolves.toBe('');
    await expect.element(dialog).not.toBeInTheDocument();
    expect(runtime.overlays.current()).toBeUndefined();
  });

  test('按 Esc 关掉、兑现成 null；焦点回到打开之前的地方', async () => {
    const rendered = await renderWorkbench();
    const cardId = await placeCard(rendered.runtime, { x: 12, y: 12, w: 168, h: 228 });
    cardElement(cardId).focus();
    rendered.runtime.overlays.register(askOverlay);
    const pending = rendered.runtime.overlays.open(askOverlay, {});
    await expect.element(dialog).toBeVisible();
    expect(document.activeElement).not.toBe(cardElement(cardId));

    await userEvent.keyboard('{Escape}');
    await expect(pending).resolves.toBeNull();
    await expect.element(dialog).not.toBeInTheDocument();
    expect(document.activeElement).toBe(cardElement(cardId));
  });

  test('视图自己处理了 Esc（preventDefault）时不关；没处理的那一下才关', async () => {
    const { pending } = await openAsk();
    await userEvent.fill(page.getByRole('textbox', { name: SEARCH_LABEL }), '找');
    await userEvent.keyboard('{Escape}');
    await expect.element(page.getByRole('textbox', { name: SEARCH_LABEL })).toHaveValue('');
    await expect.element(dialog).toBeVisible();

    await userEvent.keyboard('{Escape}');
    await expect(pending).resolves.toBeNull();
  });

  test('放大着卡时：关弹层的 Esc 和视图处理了的 Esc 都不拿去还原放大的卡', async () => {
    const rendered = await renderWorkbench();
    const cardId = await placeCard(rendered.runtime, { x: 12, y: 12, w: 168, h: 228 });
    const canvas = activeCanvasOf(rendered.runtime);
    await canvas.dispatch('maximizeCard', { cardId });
    rendered.runtime.overlays.register(askOverlay);
    const pending = rendered.runtime.overlays.open(askOverlay, {});
    await expect.element(dialog).toBeVisible();

    await userEvent.fill(page.getByRole('textbox', { name: SEARCH_LABEL }), '找');
    await userEvent.keyboard('{Escape}');
    await expect.element(page.getByRole('textbox', { name: SEARCH_LABEL })).toHaveValue('');
    await userEvent.keyboard('{Escape}');
    await expect(pending).resolves.toBeNull();
    expect(canvas.getState().maximizedCardId).toBe(cardId);

    // 弹层关了以后，Esc 照常还原放大的卡
    await userEvent.keyboard('{Escape}');
    await expect.poll(() => canvas.getState().maximizedCardId).toBeNull();
  });

  test('点遮罩取消，兑现成 null；点弹层里面不算', async () => {
    const { pending } = await openAsk();
    await userEvent.click(page.getByRole('textbox', { name: SEARCH_LABEL }));
    await expect.element(dialog).toBeVisible();
    // 遮罩铺满整个窗口、弹层在它正中：直接在遮罩本身上按下，就是点在弹层外面
    const scrim = dialog.element().parentElement;
    scrim?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    await expect(pending).resolves.toBeNull();
    await expect.element(dialog).not.toBeInTheDocument();
  });

  test('弹层的模型交回结果关掉时，焦点同样回到原处', async () => {
    const rendered = await renderWorkbench();
    const cardId = await placeCard(rendered.runtime, { x: 12, y: 12, w: 168, h: 228 });
    cardElement(cardId).focus();
    rendered.runtime.overlays.register(askOverlay);
    const pending = rendered.runtime.overlays.open(askOverlay, {});
    await userEvent.click(page.getByRole('button', { name: DONE_LABEL }));
    await expect(pending).resolves.toBe('');
    expect(document.activeElement).toBe(cardElement(cardId));
  });

  test('弹层声明的快捷键开着时归它；它没声明的外壳的键截下、不做事（需求 0045）', async () => {
    const rendered = await renderWorkbench();
    const cardId = await placeCard(rendered.runtime, { x: 12, y: 12, w: 168, h: 228 });
    cardElement(cardId).focus();
    const canvas = activeCanvasOf(rendered.runtime);
    rendered.runtime.overlays.register(askOverlay);
    const pending = rendered.runtime.overlays.open(askOverlay, {});
    await expect.element(dialog).toBeVisible();

    const newTab = new KeyboardEvent('keydown', {
      key: 't',
      code: 'KeyT',
      metaKey: true,
      bubbles: true,
      cancelable: true,
    });
    document.activeElement?.dispatchEvent(newTab);
    expect(newTab.defaultPrevented).toBe(true);
    expect(canvas.getState().cards[0]?.tabs).toHaveLength(1);

    await userEvent.keyboard('{Meta>}d{/Meta}');
    await expect(pending).resolves.toBe('');
    expect(canvas.getState().cards).toHaveLength(1);
  });

  test('弹层里再弹出来的菜单、确认框是更里面的一层：焦点在它里面时，弹层自己的快捷键截下、不做事', async () => {
    const { pending, runtime } = await openAsk();
    page.getByRole('button', { name: INNER_LABEL }).element().focus();
    const finish = new KeyboardEvent('keydown', {
      key: 'd',
      code: 'KeyD',
      metaKey: true,
      bubbles: true,
      cancelable: true,
    });
    document.activeElement?.dispatchEvent(finish);
    expect(finish.defaultPrevented).toBe(true);
    expect(runtime.overlays.current()).toBeDefined();
    await userEvent.click(page.getByRole('button', { name: DONE_LABEL }));
    await expect(pending).resolves.toBe('');
  });
});
