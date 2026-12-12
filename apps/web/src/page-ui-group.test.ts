import type { UiGroupNotice } from '@openatelier/client-core';
import { describe, expect, test, vi } from 'vitest';
import { answerCanvasSuspect } from './page-ui-group.ts';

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
