import { join } from 'node:path';

/**
 * 打包以后应用包里的布局（需求 0224，scripts/release/package-app.ts 照这个放）：页面产物（含 app.json）和 host 都在
 * `Contents/Resources/app/` 下。主进程找自己的页面和 host、读「上一个版本」的 app.json，都按这一份。
 */
const PACKAGED_APP_DIRECTORY = 'app';

/** 一个应用包的 Resources 目录（运行中的应用就是 `process.resourcesPath`）。 */
export function resourcesOf(appBundle: string): string {
  return join(appBundle, 'Contents', 'Resources');
}

/** Resources 目录下的页面产物目录，app.json 在里面。 */
export function packagedWebRootIn(resources: string): string {
  return join(resources, PACKAGED_APP_DIRECTORY, 'web');
}

/** Resources 目录下打好的 host 入口。 */
export function packagedHostScriptIn(resources: string): string {
  return join(resources, PACKAGED_APP_DIRECTORY, 'host', 'host.js');
}
