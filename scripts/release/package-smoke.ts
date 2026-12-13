/**
 * `pnpm package:app` 的无窗口冒烟（需求 0224）：用临时数据目录打开打好的应用，等 host 起好、插件都装上，再让它退出，确认
 * 这个包里起的进程都停了，最后删掉临时数据目录。单独成一个文件，是为了能用假应用测它（需求 0296）。
 */
import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { removePluginHome } from '@openatelier/testkit/node';

const SMOKE_TIMEOUT_MS = 90_000;
const SMOKE_POLL_MS = 500;
const QUIT_TIMEOUT_MS = 30_000;
/** 主进程退出后，host 和引擎跟着退要一点时间。 */
const LEFTOVER_TIMEOUT_MS = 10_000;
/** host 日志里插件起不来的那一行（host-core 的插件服务写的）。 */
const PLUGIN_FAILURE_MARKER = '次失败';

function hostPortOf(home: string): number | undefined {
  const lockFile = join(home, 'host.lock');
  if (!existsSync(lockFile)) {
    return undefined;
  }
  let lock: unknown;
  try {
    lock = JSON.parse(readFileSync(lockFile, 'utf8'));
  } catch {
    // host 刚建了锁文件还没写完：当还没起好，下一轮再读
    return undefined;
  }
  const port: unknown = Reflect.get(Object(lock), 'port');
  return typeof port === 'number' ? port : undefined;
}

function pluginFailuresIn(home: string): string[] {
  const logs = join(home, 'logs');
  if (!existsSync(logs)) {
    return [];
  }
  return readdirSync(logs)
    .flatMap((file) => readFileSync(join(logs, file), 'utf8').split('\n'))
    .filter((line) => line.includes(PLUGIN_FAILURE_MARKER));
}

/** 这台机器上从这个应用包里起的进程（主进程、Helper、host、引擎都是包里的程序）：只认得出自己打的这个包。 */
function processesUnder(appPath: string): number[] {
  const marker = `${appPath}/Contents/`;
  return execFileSync('/bin/ps', ['-axo', 'pid=,command='], { encoding: 'utf8' })
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.includes(marker))
    .map((line) => Number.parseInt(line, 10))
    .filter((pid) => Number.isSafeInteger(pid) && pid !== process.pid);
}

async function hasExitedWithin(exited: Promise<void>, timeoutMs: number): Promise<boolean> {
  return Promise.race([exited.then(() => true), sleep(timeoutMs).then(() => false)]);
}

/**
 * 让应用退出，确认它拉起的 host 和引擎都跟着停了：主进程到时不退就强杀；之后还留着的进程强杀掉，并报出来。
 * 返回没停干净的原因，停干净了是 undefined。
 */
async function quitApp(
  app: ChildProcess,
  exited: Promise<void>,
  appPath: string,
): Promise<string | undefined> {
  const problems: string[] = [];
  app.kill('SIGTERM');
  if (!(await hasExitedWithin(exited, QUIT_TIMEOUT_MS))) {
    problems.push(`应用 ${String(QUIT_TIMEOUT_MS)} 毫秒内没退出，已强制结束`);
    app.kill('SIGKILL');
    await exited;
  }
  const deadline = Date.now() + LEFTOVER_TIMEOUT_MS;
  let leftovers = processesUnder(appPath);
  while (leftovers.length > 0 && Date.now() < deadline) {
    await sleep(SMOKE_POLL_MS);
    leftovers = processesUnder(appPath);
  }
  if (leftovers.length > 0) {
    leftovers.forEach((pid) => process.kill(pid, 'SIGKILL'));
    problems.push(
      `应用退出后还留着进程 ${leftovers.join('、')}（host 或引擎没跟着停），已强制结束`,
    );
  }
  return problems.length === 0 ? undefined : problems.join('；');
}

/** 等主进程拉起 host（host 写下锁文件）。 */
async function waitForHost(app: ChildProcess, home: string): Promise<void> {
  const deadline = Date.now() + SMOKE_TIMEOUT_MS;
  while (hostPortOf(home) === undefined) {
    if (Date.now() > deadline || app.exitCode !== null) {
      throw new Error(
        `${String(SMOKE_TIMEOUT_MS)} 毫秒内 host 没起好（应用${app.exitCode === null ? '还开着' : '已经退出'}）`,
      );
    }
    await sleep(SMOKE_POLL_MS);
  }
  const failures = pluginFailuresIn(home);
  if (failures.length > 0) {
    throw new Error(`有插件起不来：\n${failures.join('\n')}`);
  }
}

/**
 * 无窗口冒烟：用临时数据目录打开打好的应用（窗口不显示、不进程序坞），等主进程拉起 host、插件都装上，再让它退出，
 * 并确认包里起的进程都停了。`appName` 是包里主程序的名字（应用身份的 `appName`）。
 * @throws 时限内没起好、有插件起不来、退出时没停干净
 */
export async function smokeTestApp(appPath: string, appName: string): Promise<void> {
  const home = mkdtempSync(join(tmpdir(), 'openatelier-smoke-'));
  mkdirSync(join(home, 'user'));
  const executable = join(appPath, 'Contents', 'MacOS', appName);
  const app = spawn(executable, [], {
    env: {
      PATH: process.env.PATH,
      OPENATELIER_HOME: home,
      HOME: join(home, 'user'),
      OPENATELIER_TEST_HIDDEN: '1',
    },
    stdio: 'ignore',
  });
  const exited = new Promise<void>((done) => app.once('exit', () => done()));
  let startProblem: string | undefined;
  try {
    await waitForHost(app, home);
  } catch (error) {
    // 先记下，退出、清理完再跟退出时的问题一起报
    startProblem = error instanceof Error ? error.message : String(error);
  }
  const quitProblem = await quitApp(app, exited, appPath);
  // 只是冒烟用的临时数据目录，不进废纸篓；带种子的包里 host 把插件仓的版本目录设成了只读，直接删会删不动
  await removePluginHome(home);
  const problems = [startProblem, quitProblem].filter((problem) => problem !== undefined);
  if (problems.length > 0) {
    throw new Error(problems.join('\n'));
  }
}
