import type { JsonValue, ToolDetail } from '@openatelier/sdk';
import { plainTerminalText } from './terminal-text.ts';
import { isPlainObject, unwrapToolValue } from './tool-name.ts';

const JSON_INDENT = 2;
// claude 把失败的命令写成「Exit code 1」，空一行再接输出
const EXIT_CODE = /^Exit code (?<code>\d+)\n*/u;

/** 一条命令跑下来的结果。 */
export interface CommandResult {
  /** 去掉了终端控制码的输出。 */
  readonly output: string;
  /** 不知道时为 `null`。 */
  readonly exitCode: number | null;
  /** 输出里没有、要另外写出来的报错；没有为 `null`。 */
  readonly error: string | null;
}

function textIn(value: JsonValue | undefined): string | null {
  const unwrapped = value === undefined ? null : unwrapToolValue(value);
  return typeof unwrapped === 'string' ? unwrapped : null;
}

/**
 * 工具报错里给人看的那句话：CLI 把它包在 `content`（一段或几段文字）或 `message` 里；认不出的包装按 JSON 写出来。
 * 没有报错返回 `null`。
 */
export function toolErrorText(error: JsonValue): string | null {
  if (error === null || typeof error === 'string') {
    return error;
  }
  const readable = isPlainObject(error)
    ? (textIn(error['content']) ?? textIn(error['message']))
    : null;
  return readable ?? JSON.stringify(error, null, JSON_INDENT);
}

/** 命令的输出和退出码。没成功时 claude 不给输出，两样都写在报错里，拆出来跟成功的一样看。 */
export function commandResultOf(
  detail: Extract<ToolDetail, { type: 'shell' }>,
  error: JsonValue,
): CommandResult {
  const errorText = toolErrorText(error);
  const output = plainTerminalText(detail.output ?? '');
  const knownCode = detail.exitCode ?? null;
  if (errorText === null || output.trim() !== '') {
    return { output, exitCode: knownCode, error: errorText };
  }
  const code = EXIT_CODE.exec(errorText)?.groups?.['code'];
  if (code === undefined) {
    return { output, exitCode: knownCode, error: errorText };
  }
  const outputInError = plainTerminalText(errorText.replace(EXIT_CODE, ''));
  return { output: outputInError, exitCode: Number(code), error: null };
}
