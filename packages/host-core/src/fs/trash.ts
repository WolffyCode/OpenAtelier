import { RemoteError } from '@openatelier/protocol';
import { unavailable } from './fs-errors.ts';
import { runSystemCommand } from './system-command.ts';

// 移到废纸篓（需求 0046）。Mac 上用系统的 NSFileManager：移进去以后访达里「放回原处」可用（2026-12-06 实测），
// 经系统自带的 osascript 调，不用另装东西，也不用「控制访达」的授权。别的系统的后台还没做

const OSASCRIPT = '/usr/bin/osascript';
// 成功时打印这一项在废纸篓里的路径；失败时抛出「<Cocoa 错误码>:<说明>」，osascript 以非零退出、写进 stderr
const TRASH_SCRIPT = `
ObjC.import('Foundation');
function run(argv) {
  const error = $();
  const trashed = $();
  const isDone = $.NSFileManager.defaultManager.trashItemAtURLResultingItemURLError(
    $.NSURL.fileURLWithPath(argv[0]), trashed, error);
  if (!isDone) {
    throw new Error(error.code + ':' + error.localizedDescription.js);
  }
  return trashed.path.js;
}`;
const COCOA_ERROR_CODE = /Error: (\d+):/u;
// NSFileNoSuchFileError、NSFileReadNoSuchFileError
const COCOA_NOT_FOUND: ReadonlySet<string> = new Set(['4', '260']);
// NSFileReadNoPermissionError、NSFileWriteNoPermissionError
const COCOA_NO_PERMISSION: ReadonlySet<string> = new Set(['257', '513']);

function stderrOf(error: unknown): string {
  const stderr: unknown = error instanceof Error ? Reflect.get(error, 'stderr') : undefined;
  return typeof stderr === 'string' ? stderr : '';
}

// 认不出的原样抛出，由服务调用入口当成 host 自己出错（INTERNAL），系统的错误文字只进日志
function trashErrorOf(error: unknown, path: string): unknown {
  const code = COCOA_ERROR_CODE.exec(stderrOf(error))?.[1] ?? '';
  if (COCOA_NOT_FOUND.has(code)) {
    return new RemoteError({ code: 'NOT_FOUND', message: `找不到 ${path}` }, { cause: error });
  }
  if (COCOA_NO_PERMISSION.has(code)) {
    return new RemoteError(
      { code: 'PERMISSION_DENIED', message: `没有权限把 ${path} 移到废纸篓` },
      { cause: error },
    );
  }
  return error;
}

/**
 * 这台电脑的废纸篓（`HostOptions.moveToTrash` 的正式实现）：只有正式入口、开发入口交给 host；测试入口一律交临时目录（需求 0254）。
 * @throws 同 {@link moveToTrash}
 */
export async function moveToSystemTrash(path: string): Promise<void> {
  await moveToTrash(path, process.platform);
}

/**
 * 把一项移到这台电脑的废纸篓，返回它在废纸篓里的路径。
 * @throws `RemoteError`：不存在 `NOT_FOUND`；没权限 `PERMISSION_DENIED`；这个系统的后台还不会移到废纸篓 `UNAVAILABLE`
 */
export async function moveToTrash(path: string, platform: NodeJS.Platform): Promise<string> {
  if (platform !== 'darwin') {
    throw unavailable('这台电脑暂时不能移到废纸篓');
  }
  try {
    const { stdout } = await runSystemCommand(OSASCRIPT, [
      '-l',
      'JavaScript',
      '-e',
      TRASH_SCRIPT,
      path,
    ]);
    return stdout.trimEnd();
  } catch (error) {
    throw trashErrorOf(error, path);
  }
}
