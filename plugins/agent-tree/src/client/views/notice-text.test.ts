import { describe, expect, test } from 'vitest';
import { treeMessages } from '../../../i18n/tree-messages.ts';
import { noticeTextOf } from './notice-text.ts';

const zhText = treeMessages.pick('zh-CN');
const enText = treeMessages.pick('en');

describe('树顶上那条提示的文字', () => {
  test('拷不进剪贴板：按失败码各说各的（需求 0123）', () => {
    expect(noticeTextOf({ kind: 'copyFailed', failure: 'UNAVAILABLE' }, zhText)).toBe(
      '没能拷到剪贴板：这里用不了系统剪贴板',
    );
    expect(noticeTextOf({ kind: 'copyFailed', failure: 'PERMISSION_DENIED' }, zhText)).toBe(
      '没能拷到剪贴板：浏览器不让写剪贴板，检查剪贴板权限、让窗口在前台后再拷一次',
    );
    expect(noticeTextOf({ kind: 'copyFailed', failure: 'INTERNAL' }, zhText)).toBe(
      '没能拷到剪贴板：写剪贴板出错了，再拷一次试试',
    );
  });

  test('英文界面的拷贝失败也是三种', () => {
    const texts = (['UNAVAILABLE', 'PERMISSION_DENIED', 'INTERNAL'] as const).map((failure) =>
      noticeTextOf({ kind: 'copyFailed', failure }, enText),
    );
    expect(texts).toEqual([
      'Couldn’t copy to the clipboard: the system clipboard is not available here',
      'Couldn’t copy to the clipboard: the browser blocked the clipboard. Check clipboard permissions, bring the window to the front and copy again',
      'Couldn’t copy to the clipboard: writing to the clipboard failed. Try copying again',
    ]);
  });

  test('别的事没成：哪件事加上原因', () => {
    expect(noticeTextOf({ kind: 'revealFailed', reason: '找不到目录' }, zhText)).toBe(
      '没能在访达中显示：找不到目录',
    );
    expect(noticeTextOf({ kind: 'renameFailed', reason: 'host 拒了' }, zhText)).toContain(
      'host 拒了',
    );
  });
});
