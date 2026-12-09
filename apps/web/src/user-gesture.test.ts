import { afterEach, describe, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { trackUserGestures } from './user-gesture.ts';

const PAST_WINDOW_MS = 1100;
const cleanups: (() => void)[] = [];

afterEach(() => {
  cleanups.splice(0).forEach((cleanup) => cleanup());
  document.body.replaceChildren();
});

function track(): () => boolean {
  const tracker = trackUserGestures(window);
  cleanups.push(tracker.dispose);
  return tracker.isUserGesture;
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

describe('是不是用户亲手开的（需求 0190）', () => {
  test('真点一下以后 1 秒内算，过了 1 秒不算', async () => {
    const button = document.createElement('button');
    button.textContent = 'open';
    document.body.append(button);
    const isUserGesture = track();
    expect(isUserGesture()).toBe(false);
    await userEvent.click(page.getByRole('button', { name: 'open' }));
    expect(isUserGesture()).toBe(true);
    await wait(PAST_WINDOW_MS);
    expect(isUserGesture()).toBe(false);
  });

  test('在输入框里打字、回车都不算；⌘ 组合键算；脚本发的点击不算', async () => {
    const input = document.createElement('input');
    input.setAttribute('aria-label', 'composer');
    document.body.append(input);
    input.focus();
    const isUserGesture = track();
    await userEvent.keyboard('abc{Enter}');
    expect(isUserGesture()).toBe(false);
    input.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    expect(isUserGesture()).toBe(false);
    await userEvent.keyboard('{Meta>}k{/Meta}');
    expect(isUserGesture()).toBe(true);
  });

  test('不在输入框里时，回车算、打出一个字母不算', async () => {
    const isUserGesture = track();
    document.body.focus();
    await userEvent.keyboard('x');
    expect(isUserGesture()).toBe(false);
    await userEvent.keyboard('{Enter}');
    expect(isUserGesture()).toBe(true);
  });
});
