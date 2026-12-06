import { expect, test } from 'vitest';
import { lastLines, plainTerminalText } from './terminal-text.ts';

const ESC = '\u001B';

test('去掉颜色、光标控制、终端链接，文字不变', () => {
  expect(plainTerminalText(`${ESC}[1;31m红的${ESC}[0m 普通${ESC}[2K`)).toBe('红的 普通');
  const link = `${ESC}]8;;https://example.com\u0007点这里${ESC}]8;;${ESC}\\`;
  expect(plainTerminalText(link)).toBe('点这里');
});

test('用回车覆盖的进度只留最后一次；Windows 的换行当普通换行', () => {
  expect(plainTerminalText('10%\r50%\r100%\n完成')).toBe('100%\n完成');
  expect(plainTerminalText('a\r\nb\r\n')).toBe('a\nb\n');
});

test('最后几行不算末尾的空行', () => {
  expect(lastLines('一\n二\n三\n\n', 2)).toBe('二\n三');
  expect(lastLines('一', 5)).toBe('一');
});
