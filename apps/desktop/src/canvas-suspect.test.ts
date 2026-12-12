import { describe, expect, test } from 'vitest';
import { suspectActionOf } from './canvas-suspect.ts';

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
