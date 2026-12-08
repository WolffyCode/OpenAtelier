import { describe, expect, test } from 'vitest';
import { messages } from '../../../i18n/messages.ts';
import { noticeTextOf } from './failure-text.ts';

const text = messages.pick('zh-CN');

describe('树顶上那条提示的文字（需求 0115）', () => {
  test('拷贝路径没写进剪贴板：按失败码各说各的', () => {
    expect(noticeTextOf({ kind: 'copyFailed', failure: 'UNAVAILABLE' }, text)).toBe(
      '没能拷贝路径：这里用不了系统剪贴板',
    );
    expect(noticeTextOf({ kind: 'copyFailed', failure: 'PERMISSION_DENIED' }, text)).toBe(
      '没能拷贝路径：浏览器不让写剪贴板，检查剪贴板权限、让窗口在前台后再拷一次',
    );
    expect(noticeTextOf({ kind: 'copyFailed', failure: 'INTERNAL' }, text)).toBe(
      '没能拷贝路径：写剪贴板出错了，再拷一次试试',
    );
  });

  test('改盘上东西没成：哪件事加上为什么', () => {
    const failed = { kind: 'failed', action: 'trash', failure: 'permission' } as const;
    expect(noticeTextOf(failed, text)).toBe('没能移到废纸篓：没有权限读这个文件夹');
  });
});
