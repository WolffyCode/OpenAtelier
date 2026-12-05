import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { ENGINE_HOME_VARIABLE } from './engine-environment.ts';
import { EngineProcess } from './engine-process.ts';
import { isProcessAlive } from './process-tree.ts';

// 一个假的 supervisor：起两个孙进程，一个留在同一个进程组，一个换到自己的进程组；收到 SIGTERM 就自己先退，
// 把孙进程留成孤儿。真实的引擎在 codex 起后台 git 时就会这样
const FAKE_SUPERVISOR = `
import { spawn } from 'node:child_process';
const keepAlive = ['-e', 'setInterval(() => {}, 1000)'];
const sameGroup = spawn(process.execPath, keepAlive, { stdio: 'ignore' });
const ownGroup = spawn(process.execPath, keepAlive, { stdio: 'ignore', detached: true });
console.log('grandchildren ' + sameGroup.pid + ' ' + ownGroup.pid);
process.on('SIGTERM', () => process.exit(0));
setInterval(() => {}, 1000);
`;

let workDirectory = '';

beforeEach(async () => {
  workDirectory = await mkdtemp(join(tmpdir(), 'oa-engine-process-'));
  await writeFile(join(workDirectory, 'supervisor.mjs'), FAKE_SUPERVISOR);
});

afterEach(async () => {
  await rm(workDirectory, { recursive: true, force: true });
});

async function spawnFakeSupervisor(): Promise<{ engine: EngineProcess; grandchildren: number[] }> {
  const outputLogPath = join(workDirectory, 'engine-output.log');
  const engine = EngineProcess.spawn({
    supervisorEntrypoint: join(workDirectory, 'supervisor.mjs'),
    engineHome: workDirectory,
    environment: { PATH: process.env.PATH ?? '', [ENGINE_HOME_VARIABLE]: workDirectory },
    outputLogPath,
  });
  for (;;) {
    const match = /grandchildren (\d+) (\d+)/.exec(await readFile(outputLogPath, 'utf8'));
    if (match !== null) {
      return { engine, grandchildren: [Number(match[1]), Number(match[2])] };
    }
    await sleep(20);
  }
}

test('正常停：supervisor 收到 SIGTERM 退出，留下的孙进程（同组的、换了组的）都被清掉；输出只写进日志文件', async () => {
  const { engine, grandchildren } = await spawnFakeSupervisor();
  expect(grandchildren.every(isProcessAlive)).toBe(true);

  await engine.stop();

  expect(engine.hasExited).toBe(true);
  expect(engine.exitDescription).toBe('退出码 0');
  expect(grandchildren.filter(isProcessAlive)).toEqual([]);
});

test('强杀：整个进程组和记下的子孙马上 SIGKILL', async () => {
  const { engine, grandchildren } = await spawnFakeSupervisor();

  await engine.kill();

  expect(engine.exitDescription).toBe('信号 SIGKILL');
  expect(grandchildren.filter(isProcessAlive)).toEqual([]);
});

test('supervisor 先崩了：没来得及记下的孤儿（换了进程组的孙进程）按继承来的数据目录变量认出来清掉', async () => {
  const { engine, grandchildren } = await spawnFakeSupervisor();
  process.kill(engine.pid, 'SIGKILL');
  await engine.exited;
  expect(grandchildren.every(isProcessAlive)).toBe(true);

  await engine.kill();

  expect(grandchildren.filter(isProcessAlive)).toEqual([]);
});
