// 终端的控制序列：颜色和光标（CSI）、窗口标题和链接（OSC，以 BEL 或 ST 结尾）、别的两个字符的
const ESCAPE = '\u001B';
const BELL = '\u0007';
const CONTROL_SEQUENCES = new RegExp(
  `${ESCAPE}\\[[0-?]*[ -/]*[@-~]|${ESCAPE}\\][^${BELL}${ESCAPE}]*(?:${BELL}|${ESCAPE}\\\\)|${ESCAPE}[@-Z\\\\-_]`,
  'gu',
);

/** 终端里最后看到的样子：去掉颜色和光标控制，用回车覆盖的一行（进度条）只留最后一次。 */
export function plainTerminalText(output: string): string {
  return output
    .replaceAll(CONTROL_SEQUENCES, '')
    .replaceAll('\r\n', '\n')
    .split('\n')
    .map((line) => line.replace(/\r+$/u, '').split('\r').at(-1) ?? '')
    .join('\n');
}

/** 最后几行；末尾的空行不算。 */
export function lastLines(text: string, count: number): string {
  return text.trimEnd().split('\n').slice(-count).join('\n');
}
