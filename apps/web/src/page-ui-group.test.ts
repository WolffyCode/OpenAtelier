import type { UiGroupNotice } from '@openatelier/client-core';
import { describe, expect, test, vi } from 'vitest';
import type { PageStartupBridge } from './desktop-bridge.ts';
import { answerCanvasSuspect, createPageUiGroup } from './page-ui-group.ts';

function partsOf() {
  return {
    show: vi.fn<(notice: UiGroupNotice) => void>(),
    reloadPage: vi.fn<() => void>(),
    onCanvasUnavailable: vi.fn<() => void>(),
  };
}

describe('Mac 主进程判画布可疑以后（需求 0267，0265 审核 S5）', () => {
  test('host 换下了、还能重载：先说一句「画布没起来」，再重载', () => {
    const parts = partsOf();
    answerCanvasSuspect(true, parts);
    expect(parts.show).toHaveBeenCalledWith({ role: 'canvas', kind: 'timed-out' });
    expect(parts.reloadPage).toHaveBeenCalledOnce();
    expect(parts.onCanvasUnavailable).not.toHaveBeenCalled();
  });

  test('host 说不重载：不提示、不重载，画布交给安全模式页', () => {
    const parts = partsOf();
    answerCanvasSuspect(false, parts);
    expect(parts.onCanvasUnavailable).toHaveBeenCalledOnce();
    expect(parts.show).not.toHaveBeenCalled();
    expect(parts.reloadPage).not.toHaveBeenCalled();
  });
});

function pageWith(startup: PageStartupBridge) {
  const items = new Map<string, string>();
  const reload = vi.fn<() => void>();
  const group = createPageUiGroup({
    storage: {
      getItem: (key) => items.get(key) ?? null,
      setItem: (key, value) => void items.set(key, value),
    },
    startup,
    reload,
    isPageHidden: () => false,
    hasLocalHost: true,
  });
  return { group, reload };
}

describe('页面接主进程的画布可疑（需求 0267 一审 S7）', () => {
  test('工作台建好以后订上主进程的回答：不重载交安全模式页；重载先提示、停一会儿再重载', () => {
    vi.useFakeTimers();
    try {
      let answer: ((shouldReload: boolean) => void) | undefined;
      const startup: PageStartupBridge = {
        reportPageReady: vi.fn<(windowId: string) => void>(),
        awaitCanvasFirstFrame: vi.fn<() => void>(),
        reportCanvasFirstFrame: vi.fn<() => void>(),
        onCanvasSuspect: (listener) => {
          answer = listener;
          return () => undefined;
        },
      };
      const { group, reload } = pageWith(startup);
      expect(answer).toBeUndefined();
      const place = {
        show: vi.fn<(notice: UiGroupNotice) => void>(),
        openCanvasUnavailable: vi.fn<() => void>(),
      };
      group.showNoticesIn(place);
      answer?.(false);
      expect(place.openCanvasUnavailable).toHaveBeenCalledOnce();
      answer?.(true);
      expect(place.show).toHaveBeenCalledWith({ role: 'canvas', kind: 'timed-out' });
      expect(reload).not.toHaveBeenCalled();
      vi.runAllTimers();
      expect(reload).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });
});
