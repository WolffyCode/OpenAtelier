import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { ENGINE_HOME_VARIABLE } from './engine-environment.ts';
import { clearEnginesUnder, EngineProcess } from './engine-process.ts';
import { isProcessAlive } from './process-tree.ts';

// 一个假的 supervisor：起两个孙进程，一个留在同一个进程组，一个换到自己的进程组；收到 SIGTERM 就自己先退，
// 把孙进程留成孤儿。真实的引擎在 codex 起后台 git 时就会这样
const FAKE_SUPERVISOR = `
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
const keepAlive = ['-e', 'setInterval(() => {}, 1000)'];
const sameGroup = spawn(process.execPath, keepAlive, { stdio: 'ignore' });
const ownGroup = spawn(process.execPath, keepAlive, { stdio: 'ignore', detached: true });
console.log('grandchildren ' + sameGroup.pid + ' ' + ownGroup.pid);
process.on('SIGTERM', () => process.exit(0));
setInterval(() => {}, 1000);
`;

// 一个像引擎那样负责的 supervisor：daemon 换自己的进程组（引擎用 detached 起 worker），环境里没有数据目录
// 变量，所以按进程组、按变量都找不到它——只有 supervisor 自己知道它的进程号。收到 SIGTERM 它负责带走 daemon
const RESPONSIBLE_SUPERVISOR = `
import { spawn } from 'node:child_process';
const invisible = { ...process.env };
delete invisible['${ENGINE_HOME_VARIABLE}'];
const daemon = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
  stdio: 'ignore',
  detached: true,
  env: invisible,
});
console.log('daemon ' + daemon.pid);
process.on('SIGTERM', () => {
  process.kill(daemon.pid, 'SIGKILL');
  process.exit(0);
});
setInterval(() => {}, 1000);
`;

// 跟真引擎一样改进程标题的 supervisor 和 daemon：macOS 上改了标题，ps -E 就读不到它们的环境变量，
// 只剩工作目录（起在引擎数据目录里）认得出。2026-12-07 调试客户端里就这样留下了孤儿引擎。
// daemon 改好标题才报进程号：报早了它的环境变量还读得到，用例就测不到要测的
const TITLED_SUPERVISOR = `
import { spawn } from 'node:child_process';
process.title = 'Fake Supervisor';
const daemon = spawn(
  process.execPath,
  ['-e', "process.title = 'Fake Daemon'; console.log('titled'); setInterval(() => {}, 1000)"],
  { stdio: ['ignore', 'pipe', 'ignore'], detached: true },
);
daemon.stdout.once('data', () => console.log('daemon ' + daemon.pid));
process.on('SIGTERM', () => {
  process.kill(daemon.pid, 'SIGKILL');
  process.exit(0);
});
setInterval(() => {}, 1000);
`;

let workDirectory = '';

beforeEach(async () => {
  workDirectory = await mkdtemp(join(tmpdir(), 'oa-engine-process-'));
  await writeFile(join(workDirectory, 'supervisor.mjs'), FAKE_SUPERVISOR);
  await writeFile(join(workDirectory, 'responsible-supervisor.mjs'), RESPONSIBLE_SUPERVISOR);
  await writeFile(join(workDirectory, 'titled-supervisor.mjs'), TITLED_SUPERVISOR);
});

afterEach(async () => {
  await rm(workDirectory, { recursive: true, force: true });
});

/** 起一个会自己带走 daemon 的假 supervisor（默认是「daemon 只有它自己知道」那个），返回 daemon 的进程号。 */
async function spawnResponsibleSupervisor(
  script = 'responsible-supervisor.mjs',
): Promise<{ engine: EngineProcess; daemon: number }> {
  const outputLogPath = join(workDirectory, 'engine-output.log');
  const engine = EngineProcess.spawn({
    supervisorEntrypoint: join(workDirectory, script),
    engineHome: workDirectory,
    environment: { PATH: process.env.PATH ?? '', [ENGINE_HOME_VARIABLE]: workDirectory },
    outputLogPath,
  });
  for (;;) {
    const match = /daemon (\d+)/.exec(await readFile(outputLogPath, 'utf8'));
    if (match !== null) {
      return { engine, daemon: Number(match[1]) };
    }
    await sleep(20);
  }
}

async function spawnFakeSupervisor(): Promise<{
  engine: EngineProcess;
  grandchildren: number[];
}> {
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

test('supervisor 还在：给它 SIGTERM，让引擎自己带走它起的 daemon，不直接按进程组强杀', async () => {
  const { engine, daemon } = await spawnResponsibleSupervisor();
  expect(isProcessAlive(daemon)).toBe(true);

  await engine.stop();

  expect(engine.exitDescription).toBe('退出码 0');
  expect(isProcessAlive(daemon)).toBe(false);
});

test('supervisor 先崩了：没来得及记下的孤儿（换了进程组的孙进程）按继承来的数据目录变量认出来清掉', async () => {
  const { engine, grandchildren } = await spawnFakeSupervisor();
  process.kill(engine.pid, 'SIGKILL');
  await engine.exited;
  expect(grandchildren.every(isProcessAlive)).toBe(true);

  await engine.stop();

  expect(grandchildren.filter(isProcessAlive)).toEqual([]);
});

test('起自己的引擎之前，上一个 host 留下的引擎（带着同一个数据目录）先清掉', async () => {
  const { engine, daemon } = await spawnResponsibleSupervisor();
  // 装作上一个 host 被强杀：我们这边不管它了，supervisor 和它的 daemon 都留着
  expect(isProcessAlive(engine.pid)).toBe(true);
  expect(isProcessAlive(daemon)).toBe(true);

  await clearEnginesUnder(workDirectory);

  expect(isProcessAlive(engine.pid)).toBe(false);
  // supervisor 收到 SIGTERM 时自己带走了 daemon
  expect(isProcessAlive(daemon)).toBe(false);
});

test('上一个 host 留下的引擎改了进程标题、读不到环境变量：按工作目录认出来，supervisor 和 daemon 都清掉', async () => {
  const { engine, daemon } = await spawnResponsibleSupervisor('titled-supervisor.mjs');
  expect(isProcessAlive(engine.pid)).toBe(true);
  expect(isProcessAlive(daemon)).toBe(true);

  await clearEnginesUnder(workDirectory);

  expect(isProcessAlive(engine.pid)).toBe(false);
  expect(isProcessAlive(daemon)).toBe(false);
});

test('supervisor 崩了、留下改了标题的 daemon：停的时候按工作目录认出来清掉', async () => {
  const { engine, daemon } = await spawnResponsibleSupervisor('titled-supervisor.mjs');
  process.kill(engine.pid, 'SIGKILL');
  await engine.exited;
  expect(isProcessAlive(daemon)).toBe(true);

  await engine.stop();

  expect(isProcessAlive(daemon)).toBe(false);
});

test('清的只认自己这个引擎数据目录：用户自己那个引擎（~/.paseo）的进程一定不碰', async () => {
  // 只拿路径当环境变量的值，不碰用户真的 ~/.paseo
  const theirs = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
    env: { PATH: process.env.PATH ?? '', [ENGINE_HOME_VARIABLE]: join(homedir(), '.paseo') },
  });
  // 名字跟我们的只差一截、或者在我们底下一层的，也都不碰
  const nearby = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
    env: { PATH: process.env.PATH ?? '', [ENGINE_HOME_VARIABLE]: `${workDirectory}-other` },
  });
  const { engine, daemon } = await spawnResponsibleSupervisor();
  try {
    await clearEnginesUnder(workDirectory);

    expect(isProcessAlive(engine.pid)).toBe(false);
    expect(isProcessAlive(daemon)).toBe(false);
    expect(isProcessAlive(theirs.pid ?? 0)).toBe(true);
    expect(isProcessAlive(nearby.pid ?? 0)).toBe(true);
  } finally {
    theirs.kill('SIGKILL');
    nearby.kill('SIGKILL');
  }
});
