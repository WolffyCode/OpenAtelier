import { dirname, join } from 'node:path';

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

/** Resources 目录下安装包带的插件包（需求 0268）：`seeds.json`、`seeds.sig` 和各插件包。 */
export function packagedSeedsIn(resources: string): string {
  return join(resources, PACKAGED_APP_DIRECTORY, 'plugins');
}

/** Resources 目录下的换包脚本（需求 0226）：主进程装更新时把它拷到包外再跑。 */
export function swapScriptIn(resources: string): string {
  return join(resources, 'update', 'swap.sh');
}

/** 一个 Resources 目录（`…/<应用名>.app/Contents/Resources`，运行中的应用就是 `process.resourcesPath`）所在的应用包。 */
export function appBundleOf(resources: string): string {
  return dirname(dirname(resources));
}
