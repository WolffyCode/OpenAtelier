// 契约测试起的 host 进程的入口：跟 main.ts 一样，只是多装一个示例插件
import { BUILTIN_PLUGINS } from '../builtin-plugins.ts';
import { runHostProcess } from '../run-host.ts';
import * as examplePlugin from './example-plugin.ts';

await runHostProcess([...BUILTIN_PLUGINS, examplePlugin]);
