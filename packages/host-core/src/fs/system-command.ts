import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

/**
 * 跑一条系统自带的命令（不经 shell，参数原样传），返回它打印的东西；非零退出、超过 `timeout` 毫秒、
 * 打印的超过 `maxBuffer` 字节时失败，错误上带着 `stderr`。`signal` 取消时停掉命令、失败。
 */
export type RunSystemCommand = (
  file: string,
  args: readonly string[],
  options?: {
    readonly timeout?: number;
    readonly maxBuffer?: number;
    readonly signal?: AbortSignal;
  },
) => Promise<{ readonly stdout: string }>;

/** 真的跑：文件服务移到废纸篓、在文件管理器里显示、读访达侧栏、按标签找、取图标时用。 */
export const runSystemCommand: RunSystemCommand = promisify(execFile);
