import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

/** 跑一条系统自带的命令（不经 shell，参数原样传），返回它打印的东西；非零退出时失败，错误上带着 `stderr`。 */
export type RunSystemCommand = (
  file: string,
  args: readonly string[],
) => Promise<{ readonly stdout: string }>;

/** 真的跑：文件服务移到废纸篓、在文件管理器里显示时用。 */
export const runSystemCommand: RunSystemCommand = promisify(execFile);
