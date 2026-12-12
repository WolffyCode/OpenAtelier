// 启动器测试用的假 host（需求 0225）：把自己拿到的两个更新变量、种子目录（需求 0268）写进 OPENATELIER_TEST_PROBE_FILE 指的文件，
// 再照真 host 的样子打一行 READY，等标准输入关掉（启动器停下）就退出。用来看启动器到底交给子进程什么环境。
import { writeFileSync } from 'node:fs';
import { formatLaunchLine } from '../launch-lines.ts';

const PROBE_FILE_VARIABLE = 'OPENATELIER_TEST_PROBE_FILE';
// 不会真去连：启动器拉起的 host 打了 READY 就算起好
const UNUSED_PORT = 1;

const probeFile = process.env[PROBE_FILE_VARIABLE];
if (probeFile === undefined) {
  throw new Error(`没给 ${PROBE_FILE_VARIABLE}`);
}
writeFileSync(
  probeFile,
  JSON.stringify({
    context: process.env.OPENATELIER_UPDATE_CONTEXT ?? null,
    proxy: process.env.OPENATELIER_UPDATE_PROXY ?? null,
    seeds: process.env.OPENATELIER_SEEDS_DIRECTORY ?? null,
  }),
);
process.stdout.write(
  formatLaunchLine({ kind: 'ready', hostId: 'update-env-probe', port: UNUSED_PORT }),
);
process.stdin.resume();
process.stdin.on('end', () => process.exit(0));
