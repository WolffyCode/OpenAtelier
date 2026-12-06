import { unavailable } from './fs-errors.ts';

// 在 host 那台电脑的文件管理器里显示一项（需求 0046）。Mac 上是访达；别的系统的后台还没做

const MAC_OPEN = '/usr/bin/open';
// open 的 -R：不打开这一项，而是在访达里显示它
const MAC_REVEAL_FLAG = '-R';

/** 显示时要的：是哪个系统，怎么跑系统命令（测试换成只记不跑的，真跑会弹出访达窗口）。 */
export interface RevealSystem {
  readonly platform: NodeJS.Platform;
  readonly run: (file: string, args: readonly string[]) => Promise<unknown>;
}

/**
 * 在这台电脑的文件管理器里显示一项：Mac 上让访达打开它所在的目录并选中它。
 * @throws `RemoteError`（`UNAVAILABLE`）：这个系统的后台还不会时
 */
export async function revealInFileManager(path: string, system: RevealSystem): Promise<void> {
  if (system.platform !== 'darwin') {
    throw unavailable('这台电脑的后台还不会在文件管理器里显示');
  }
  await system.run(MAC_OPEN, [MAC_REVEAL_FLAG, path]);
}
