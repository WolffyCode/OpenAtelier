// host 打包后的入口（需求 0224）：装好的应用里没有仓库，出厂插件的清单和两半由构建时生成的表静态编进来；
// 开发时的入口是 main.ts，从仓库的插件目录读
import { packagedCandidateOf } from '@openatelier/host-core';
import { packagedPlugins } from 'virtual:openatelier/packaged-plugins';
import { runHostProcess } from './run-host.ts';

await runHostProcess(() => Promise.resolve(packagedPlugins.map(packagedCandidateOf)));
