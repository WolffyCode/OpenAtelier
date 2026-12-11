// host 打包后的入口（需求 0224、0242）：正式包、测试包都用它。装着的插件由 host-core 从插件仓读；不 import 仓库插件那段，
// 所以打出来的 host.js 里没有它（设计第 12 节）。开发时的入口是 main.ts。移进废纸篓用这台电脑的
import { moveToSystemTrash } from '@openatelier/host-core';
import { runHostProcess } from './run-host.ts';

await runHostProcess({ trashOf: () => moveToSystemTrash });
