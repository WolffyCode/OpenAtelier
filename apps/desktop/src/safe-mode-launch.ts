// 以安全模式启动（需求 0267）：带 `--safe-mode` 参数、或者启动时按着 ⇧，启动器以安全模式拉起 host，host 只起系统插件。
// 「以安全模式重新启动」「正常重新启动」就是带上、去掉这个参数整个重开应用。这里只放纯函数和读 ⇧ 的那一步，接到 main.ts。

/** 以安全模式启动的命令行参数。 */
export const SAFE_MODE_ARGUMENT = '--safe-mode';

// osascript 跑的 JXA：读此刻按着的修饰键（NSEvent.modifierFlags），不要辅助功能权限、不弹窗
const MODIFIER_FLAGS_SCRIPT = 'ObjC.import("AppKit"); $.NSEvent.modifierFlags';
/** `NSEventModifierFlagShift`：修饰键里 ⇧ 是第 17 位。 */
const SHIFT_FLAG_BIT = 17;
const SHIFT_FLAG = 1 << SHIFT_FLAG_BIT;
/** 读 ⇧ 最多等这么久：本机约 0.1 秒，超过了当没按，不拖慢启动。 */
export const SHIFT_READ_TIMEOUT_MS = 1000;

/** 跑一次 osascript：给参数和时限，回标准输出。 */
export type RunScript = (args: readonly string[], timeoutMs: number) => Promise<string>;

/** 读 ⇧ 要的：跑 osascript 的函数（单测换成假的）、出错时记一笔。 */
export interface ShiftReader {
  readonly run: RunScript;
  readonly log: (message: string) => void;
}

/**
 * 启动这一刻按没按着 ⇧（方案第 10 节第 12 件）：Electron 没有启动时读修饰键的接口，用系统自带的 osascript 跑一句 JXA。
 * 读出错、超时、读回来的不是数，都当没按，记一条。
 */
export async function isShiftHeld(reader: ShiftReader): Promise<boolean> {
  try {
    const output = await reader.run(
      ['-l', 'JavaScript', '-e', MODIFIER_FLAGS_SCRIPT],
      SHIFT_READ_TIMEOUT_MS,
    );
    const flags = Number(output.trim());
    if (!Number.isSafeInteger(flags)) {
      reader.log(`读 ⇧ 读回来的不是数，当没按：${output.trim()}`);
      return false;
    }
    return (flags & SHIFT_FLAG) !== 0;
  } catch (error) {
    // 读不到不挡启动：照正常模式起
    reader.log(`读 ⇧ 没读成，当没按：${error instanceof Error ? error.message : String(error)}`);
    return false;
  }
}

/** 这次启动是不是安全模式：命令行带了 `--safe-mode`，或者按着 ⇧（测试里不读 ⇧，传 `undefined`）。 */
export async function isSafeModeLaunch(
  argv: readonly string[],
  readShift: (() => Promise<boolean>) | undefined,
): Promise<boolean> {
  if (argv.includes(SAFE_MODE_ARGUMENT)) {
    return true;
  }
  return readShift === undefined ? false : readShift();
}

/** 重开应用时交给 `app.relaunch` 的参数：原来的参数（去掉可执行文件那一个），按要不要安全模式加上或去掉 `--safe-mode`。 */
export function relaunchArgumentsOf(argv: readonly string[], isSafeMode: boolean): string[] {
  const kept = argv.slice(1).filter((argument) => argument !== SAFE_MODE_ARGUMENT);
  return isSafeMode ? [...kept, SAFE_MODE_ARGUMENT] : kept;
}
