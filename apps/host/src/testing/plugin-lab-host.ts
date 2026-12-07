// 插件机制的 host 契约测试起的 host 进程的入口（需求 0107），装哪些插件见 plugin-lab.ts
import { runHostProcess } from '../run-host.ts';
import { pluginLabCandidates } from './plugin-lab.ts';

await runHostProcess(pluginLabCandidates);
