import { expect, test } from 'vitest';
import { commandResultOf, toolErrorText } from './tool-error.ts';

const SHELL = { type: 'shell', command: 'pnpm test' } as const;

test('报错里给人看的那句话：包在 content、message 里的都剥出来；认不出的写成 JSON', () => {
  expect(toolErrorText(null)).toBeNull();
  expect(toolErrorText('直接一句')).toBe('直接一句');
  expect(toolErrorText({ type: 'tool_result', content: '没有权限', is_error: true })).toBe(
    '没有权限',
  );
  expect(toolErrorText({ content: [{ type: 'text', text: '分段的' }] })).toBe('分段的');
  expect(toolErrorText({ message: '超时' })).toBe('超时');
  expect(toolErrorText({ code: 7 })).toBe('{\n  "code": 7\n}');
});

test('没成功的命令：退出码和输出从报错里拆出来', () => {
  const error = { type: 'tool_result', content: 'Exit code 2\n\n\u001B[31m坏了\u001B[0m' };
  expect(commandResultOf(SHELL, error)).toEqual({ output: '坏了', exitCode: 2, error: null });
});

test('自己带了输出的用自己的；报错不是命令输出的另外写', () => {
  const withOutput = { ...SHELL, output: '原来的输出', exitCode: 1 };
  expect(commandResultOf(withOutput, { message: '退出了' })).toEqual({
    output: '原来的输出',
    exitCode: 1,
    error: '退出了',
  });
  expect(commandResultOf(SHELL, '被中断了')).toEqual({
    output: '',
    exitCode: null,
    error: '被中断了',
  });
  expect(commandResultOf({ ...SHELL, output: 'ok', exitCode: 0 }, null)).toEqual({
    output: 'ok',
    exitCode: 0,
    error: null,
  });
});
