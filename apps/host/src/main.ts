// host 的开发入口（需求 0242）：`pnpm dev:web`、`pnpm dev:desktop` 起的 host 用它。比打包入口多交一样仓库插件：
// plugins/ 下第 2 版的插件现构建、登记（设计第 12 节）。装着的插件由 host-core 从插件仓读；移进废纸篓用这台电脑的
import { moveToSystemTrash } from '@openatelier/host-core';
import { repoPluginsOf } from './repo-plugins.ts';
import { runHostProcess } from './run-host.ts';

await runHostProcess({ repoPluginsOf, trashOf: () => moveToSystemTrash });
