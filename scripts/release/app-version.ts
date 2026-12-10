/**
 * 打印当前检出构建出来的软件版本号和提交号（需求 0182），一行 JSON：`{"version":"0.3.1-alpha+1a2b3c4d","commit":"1a2b3c4d"}`。
 * 页面构建（apps/web/vite.config.ts）调这个命令拿版本号：算法只在 versions.ts 一处，页面那边不跨包引脚本。
 */
import { resolve } from 'node:path';
import { appVersionOf, buildCommitOf } from './versions.ts';

const REPOSITORY = resolve(import.meta.dirname, '..', '..');

console.log(
  JSON.stringify({ version: appVersionOf(REPOSITORY), commit: buildCommitOf(REPOSITORY) }),
);
