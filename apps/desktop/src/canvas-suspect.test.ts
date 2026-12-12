import { describe, expect, test } from 'vitest';
import { isPageReloadStart, suspectActionOf } from './canvas-suspect.ts';

describe('主进程判画布可疑以后（需求 0267 一审 M1）', () => {
  test('渲染进程卡死：不管 host 回不回重载、回没回，主进程自己弄掉渲染进程再重载', () => {
    for (const shouldReload of [true, false, undefined]) {
      expect(suspectActionOf('unresponsive', shouldReload)).toEqual({ kind: 'crash-and-reload' });
    }
  });

  test('15 秒没第一帧：交给页面；要重载时主进程另开兜底计时，不重载时不开', () => {
    expect(suspectActionOf('no-first-frame', true)).toEqual({
      kind: 'hand-to-page',
      shouldReload: true,
      hasFallback: true,
    });
    expect(suspectActionOf('no-first-frame', false)).toEqual({
      kind: 'hand-to-page',
      shouldReload: false,
      hasFallback: false,
    });
    expect(suspectActionOf('no-first-frame', undefined)).toBeUndefined();
  });
});

describe('兜底计时什么时候算页面开始重载了（复审 R1）', () => {
  test('只认主框架、换了文档的导航；子框架的加载、同一个文档里的跳转不算', () => {
    expect(isPageReloadStart({ isMainFrame: true, isSameDocument: false })).toBe(true);
    expect(isPageReloadStart({ isMainFrame: false, isSameDocument: false })).toBe(false);
    expect(isPageReloadStart({ isMainFrame: true, isSameDocument: true })).toBe(false);
  });
});
