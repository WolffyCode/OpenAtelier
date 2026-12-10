import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { appUpdatePaths, previousVersionOf } from '@openatelier/host-core/app-update-install';
import type { PreviousRelease } from '@openatelier/protocol';
import { APP_INFO_FILE, parseAppBuildInfo } from '@openatelier/web/desktop-bridge';
import { packagedWebRootIn, resourcesOf } from './packaged-layout.ts';

/**
 * 读「上一个版本」（需求 0225 定，0226 的「回到上一个版本…」和检查器的状态都用）：`app-updates/previous/` 里那个
 * `app-<版本>` 的 app.json，给出版本和画布格式号。退回前要告诉用户「画布布局会清空」就看这个格式号。
 * 没有「上一个」、或者它的 app.json 读不出，都是 undefined：读不出就不知道退回去会怎样，当没有，不让退（经 `log` 记一条）。
 */
export async function readPreviousRelease(
  hostHome: string,
  log: (message: string) => void,
): Promise<PreviousRelease | undefined> {
  const paths = appUpdatePaths(hostHome);
  let entries: string[];
  try {
    entries = await readdir(paths.previous);
  } catch {
    // 还没有过「上一个版本」（第一次装上、或者从没更新过）
    return undefined;
  }
  const versions = entries.map(previousVersionOf).filter((entry) => entry !== undefined);
  const [version] = versions;
  if (version === undefined) {
    return undefined;
  }
  if (versions.length > 1) {
    // 只该有一个；多了说明换包断在半路，不知道哪个才是，不让退
    log(`「上一个版本」不止一个（${versions.join('、')}），这次不能退回`);
    return undefined;
  }
  const appInfoFile = join(
    packagedWebRootIn(resourcesOf(paths.previousAppOf(version))),
    APP_INFO_FILE,
  );
  try {
    const info = parseAppBuildInfo(await readFile(appInfoFile, 'utf8'));
    return { version: info.version, canvasFormat: info.dataFormats.canvas };
  } catch (error) {
    // 包不完整或者被改过：记一条，当没有「上一个」
    log(
      `「上一个版本」的 ${APP_INFO_FILE} 读不出：${error instanceof Error ? error.message : String(error)}`,
    );
    return undefined;
  }
}
