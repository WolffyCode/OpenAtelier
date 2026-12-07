// host 的正式入口：按仓库的出厂清单 plugins/bundled.json 装插件（需求 0107）。插件目录按仓库里的位置找，跟 testkit
// 找 host 入口一样；打包以后从安装包里找，随打包一起做
import { fileURLToPath } from 'node:url';
import { readPluginCandidates } from '@openatelier/host-core';
import { runHostProcess } from './run-host.ts';

const PLUGINS_ROOT = fileURLToPath(new URL('../../../plugins/', import.meta.url));
const BUNDLED_FILE = fileURLToPath(new URL('../../../plugins/bundled.json', import.meta.url));

await runHostProcess(() =>
  readPluginCandidates({ bundledFile: BUNDLED_FILE, pluginsRoot: PLUGINS_ROOT }),
);
