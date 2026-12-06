import { afterEach, describe, expect, test, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { installFullScreenShortcut } from './window-full-screen.ts';

// 测试页面跑在 iframe 里，真进网页全屏要 iframe 允许；这里换掉浏览器的全屏接口，只看什么时候调了什么
const cleanups: (() => void)[] = [];
const MAC_KEYBOARD = { platform: 'mac', overrides: {} } as const;

afterEach(() => {
  cleanups.splice(0).forEach((cleanup) => cleanup());
  vi.restoreAllMocks();
});

function install(): { errors: unknown[] } {
  const errors: unknown[] = [];
  cleanups.push(
    installFullScreenShortcut(
      () => MAC_KEYBOARD,
      (error) => errors.push(error),
    ),
  );
  return { errors };
}

describe('浏览器页面的窗口全屏（需求 0025）', () => {
  test('⌘↩、⌃⌘F 进网页全屏，进去以后把 Esc 留给页面', async () => {
    const requestFullscreen = vi
      .spyOn(document.documentElement, 'requestFullscreen')
      .mockResolvedValue(undefined);
    const lock = vi.fn<(keyCodes: readonly string[]) => Promise<void>>(() => Promise.resolve());
    vi.spyOn(navigator, 'keyboard', 'get').mockReturnValue({ lock });
    const { errors } = install();
    await userEvent.keyboard('{Meta>}{Enter}{/Meta}');
    await expect.poll(() => lock.mock.calls).toEqual([[['Escape']]]);
    await userEvent.keyboard('{Control>}{Meta>}f{/Meta}{/Control}');
    await expect.poll(() => requestFullscreen.mock.calls).toHaveLength(2);
    expect(errors).toEqual([]);
  });

  test('已经在全屏里再按就退出', async () => {
    vi.spyOn(document, 'fullscreenElement', 'get').mockReturnValue(document.documentElement);
    const exitFullscreen = vi.spyOn(document, 'exitFullscreen').mockResolvedValue(undefined);
    install();
    await userEvent.keyboard('{Meta>}{Enter}{/Meta}');
    await expect.poll(() => exitFullscreen.mock.calls).toHaveLength(1);
  });

  test('切不成时报出来，不吞掉', async () => {
    vi.spyOn(document.documentElement, 'requestFullscreen').mockRejectedValue(
      new Error('不让全屏'),
    );
    const { errors } = install();
    await userEvent.keyboard('{Meta>}{Enter}{/Meta}');
    await expect.poll(() => errors.map(String)).toEqual(['Error: 不让全屏']);
  });

  test('别的键、输入法组字时的全屏键都不管', async () => {
    const requestFullscreen = vi
      .spyOn(document.documentElement, 'requestFullscreen')
      .mockResolvedValue(undefined);
    install();
    await userEvent.keyboard('{Meta>}d{/Meta}');
    window.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Enter',
        code: 'Enter',
        metaKey: true,
        isComposing: true,
      }),
    );
    expect(requestFullscreen).not.toHaveBeenCalled();
  });
});
