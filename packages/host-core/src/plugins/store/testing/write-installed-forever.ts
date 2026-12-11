import { readFile } from 'node:fs/promises';
import { installedStateSchema } from '../installed-record.ts';
import { PluginStore } from '../plugin-store.ts';
import { forbiddenTrash } from './forbidden-trash.ts';

// 插件仓测试用（需求 0239）：轮流把几份记录整份写进 installed.json，一直写到被杀。写完第一份往标准输出打一行，
// 测试等到它再开始计时去杀：进程起来、载入模块要几百毫秒，不等的话多半还没开始写就被杀了
// 参数：数据目录、存着几份记录（JSON 数组）的文件
// argv 前两项是 node 和这个脚本
const SCRIPT_ARGUMENTS_START = 2;
const [home, statesFile] = process.argv.slice(SCRIPT_ARGUMENTS_START);
if (home === undefined || statesFile === undefined) {
  throw new Error('用法：write-installed-forever.ts <数据目录> <记录文件>');
}
const states = installedStateSchema.array().parse(JSON.parse(await readFile(statesFile, 'utf8')));
// 这个子进程只写记录，不清孤儿，用不到警告
const store = new PluginStore({
  home,
  logger: { warn: () => undefined },
  moveToTrash: forbiddenTrash,
});
for (let round = 0; ; round += 1) {
  const state = states[round % states.length];
  if (state !== undefined) {
    await store.write(state);
  }
  if (round === 0) {
    process.stdout.write('writing\n');
  }
}
