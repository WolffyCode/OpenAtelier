import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ReleaseChannel } from '@openatelier/sdk';

/**
 * 软件图标的布局（需求 0234）：`apps/desktop/icons/<套>/` 下放矢量母版，和从母版生成的成品。打包按通道挑 .icns，
 * 没打包的开发版用 PNG 设程序坞图标，`pnpm release:app-icons` 照这一份生成。
 */

/** 一套图标：发布通道直接用通道名（`RELEASE_IDENTITIES` 的键），没打包的开发版是 `dev`。 */
export type AppIconSet = ReleaseChannel | 'dev';

/** 128 点起用的大图母版。 */
export const LARGE_SOURCE_FILE = 'icon.svg';
/** 16、32 点用的简化版：去掉点阵和星芒、卡片加大，缩到十几个像素还认得出。这一份带投影和玻璃边，画 64 像素那张。 */
export const SMALL_SOURCE_FILE = 'icon-small.svg';
/** 同一个简化版去掉投影和玻璃边、只描一圈淡边：画 16、32 像素那几张，投影和高光在这么小时只会糊成一圈脏边。 */
export const SMALL_FLAT_SOURCE_FILE = 'icon-small-flat.svg';
/** 发布通道的成品：给 electron-builder，进应用包。 */
const ICNS_FILE = 'icon.icns';
/** 开发版的成品：1024 的 PNG，主进程启动时设成程序坞图标。 */
const DEV_PNG_FILE = 'icon.png';

/** 这一套图标的目录。只在仓库里有意义：打包后的应用不带这个目录，用应用包自己的图标。 */
export function appIconDirectoryOf(set: AppIconSet): string {
  return join(fileURLToPath(new URL('../icons/', import.meta.url)), set);
}

/** 这个通道打包时用的 .icns。 */
export function releaseIconOf(channel: ReleaseChannel): string {
  return join(appIconDirectoryOf(channel), ICNS_FILE);
}

/** 没打包的开发版的程序坞图标。 */
export function devIconFile(): string {
  return join(appIconDirectoryOf('dev'), DEV_PNG_FILE);
}
