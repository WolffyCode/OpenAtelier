import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { appUpdatePaths, TRASH_PREFIX } from '@openatelier/host-core/app-update-install';
import { type AppInstallResult, appInstallResultSchema } from '@openatelier/protocol';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { relayArguments, type RunningApp } from './app-update-install.ts';
import { startSwapClock } from './swap-clock-testing.ts';

/**
 * 换包脚本（需求 0226）：真的用 /bin/sh 跑，应用是假的 .app——主程序是一小段 shell，起来时把自己的版本记进
 * 「打开记录」，版本对得上时写起好标记，然后一直跑着（直到被停掉或者测试收尾）。
 */

const SWAP_SCRIPT = new URL('../update/swap.sh', import.meta.url).pathname;
const APP_NAME = 'Fake Atelier';
/** 只缩短模拟等待预算；sleep 由父测试放行，假应用的真实调度不消耗健康等待步数。 */
const EXIT_WAIT_SECONDS = 1;
const HEALTH_WAIT_SECONDS = 2;
const EXIT_USAGE = 64;
const POLL_MS = 100;
const BACKGROUND_DELETE_TIMEOUT_MS = 5_000;
const LAUNCH_TIMEOUT_MS = 5_000;
/** 假进程自己最多跑这么久，测试收尾漏停了也会自己退。 */
const FAKE_LIFETIME_SECONDS = 60;

const FAKE_MAIN = `#!/bin/sh
app=$(cd "$(dirname "$0")/../.." && pwd)
version=$(cat "\${app}/Contents/version")
if [ "$#" -eq 0 ]; then
  echo "\${version}" >> "\${OA_FAKE_LAUNCHES}"
  echo "$$" > "\${OA_FAKE_PIDS}/\${version}"
  if [ -e "\${OA_FAKE_TRIAL}" ]; then cp "\${OA_FAKE_TRIAL}" "\${OA_FAKE_PIDS}/trial-seen-by-\${version}"; fi
  if [ "\${version}" = "\${OA_FAKE_HEALTHY_VERSION}" ]; then
    /bin/sleep "\${OA_FAKE_HEALTHY_DELAY_SECONDS:-0}"
    touch "\${OA_FAKE_HEALTHY_MARKER}"
  fi
  touch "\${OA_FAKE_PIDS}/ready-\${version}"
fi
ticks=0
while [ "\${ticks}" -lt ${String(FAKE_LIFETIME_SECONDS * 5)} ]; do
  /bin/sleep 0.2
  ticks=$((ticks + 1))
done
`;

interface World {
  readonly root: string;
  readonly applications: string;
  readonly currentApp: string;
  readonly home: string;
  readonly paths: ReturnType<typeof appUpdatePaths>;
  readonly windowData: string;
  readonly logFile: string;
  readonly launches: string;
  readonly pids: string;
}

const worlds: string[] = [];
const helpers: ChildProcess[] = [];
/** 这个用例最近一次换包的结果文件和日志。afterEach 会清临时目录，所以脚本一结束就先存下来。 */
let swapDiagnostics: string | undefined;

/** 停掉这个测试自己起的进程：命令行里带着它的临时目录（目录名带随机串，认不错）。 */
function stopProcessesUnder(root: string): void {
  const lines = execFileSync('/bin/ps', ['-axww', '-o', 'pid=,command='], { encoding: 'utf8' });
  for (const line of lines.split('\n')) {
    if (!line.includes(root)) {
      continue;
    }
    const pid = Number.parseInt(line.trim(), 10);
    if (Number.isSafeInteger(pid) && pid !== process.pid) {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {
        // 刚好自己退了
      }
    }
  }
}

// 每个用例只登记一次：一个用例跑几次换包也只贴最后一次；在用例里登记，超时后还在跑的换包也不会在用例外调它
beforeEach(({ onTestFailed }) => {
  swapDiagnostics = undefined;
  onTestFailed(({ task }) => {
    if (swapDiagnostics === undefined) {
      return;
    }
    // 只补已有断言错误的上下文，不改变成败
    for (const error of task.result?.errors ?? []) {
      error.message += `\n${swapDiagnostics}`;
    }
  });
});

afterEach(() => {
  for (const helper of helpers.splice(0)) {
    helper.kill('SIGKILL');
  }
  for (const root of worlds.splice(0)) {
    stopProcessesUnder(root);
    // 测试自己的临时目录，不进废纸篓；先把改成只读的目录改回来
    execFileSync('/bin/chmod', ['-R', 'u+w', root]);
    rmSync(root, { recursive: true, force: true });
  }
});

function makeFakeApp(path: string, version: string): void {
  const macos = join(path, 'Contents', 'MacOS');
  mkdirSync(macos, { recursive: true });
  mkdirSync(join(path, 'Contents', 'Resources'), { recursive: true });
  writeFileSync(join(path, 'Contents', 'version'), version);
  writeFileSync(join(macos, APP_NAME), FAKE_MAIN, { mode: 0o755 });
}

function versionOf(app: string): string {
  return readFileSync(join(app, 'Contents', 'version'), 'utf8');
}

/** `applicationsName`：放应用的目录叫什么，默认 Applications；中文路径的用例用带中文和空格的名字。 */
function makeWorld(currentVersion: string, applicationsName = 'Applications'): World {
  const root = mkdtempSync(join(tmpdir(), 'openatelier-swap-'));
  worlds.push(root);
  const applications = join(root, applicationsName);
  const currentApp = join(applications, `${APP_NAME}.app`);
  makeFakeApp(currentApp, currentVersion);
  const home = join(root, 'home');
  const paths = appUpdatePaths(home);
  mkdirSync(paths.root, { recursive: true });
  const windowData = join(root, 'window-data');
  mkdirSync(windowData);
  const pids = join(root, 'pids');
  mkdirSync(pids);
  return {
    root,
    applications,
    currentApp,
    home,
    paths,
    windowData,
    logFile: join(root, 'logs', 'update.log'),
    launches: join(root, 'launches.txt'),
    pids,
  };
}

function stage(world: World, version: string): string {
  const staged = world.paths.stagedAppOf(version, APP_NAME);
  makeFakeApp(staged, version);
  return staged;
}

/** 脚本把应用放到后台起，自己马上退出：等打开记录写到这么多条。 */
async function launchesAfter(world: World, count: number): Promise<string[]> {
  await eventually(() => launchesIn(world).length >= count, LAUNCH_TIMEOUT_MS);
  return launchesIn(world);
}

function launchesIn(world: World): string[] {
  if (!existsSync(world.launches)) {
    return [];
  }
  return readFileSync(world.launches, 'utf8').split('\n').filter(Boolean);
}

/** 一个已经退出（也已被收走、不是僵尸）的进程号：旧版早就退了的情况。 */
async function exitedPid(): Promise<number> {
  const child = spawn('/usr/bin/true');
  const { pid } = child;
  if (pid === undefined) {
    throw new Error('起不了 /usr/bin/true');
  }
  await new Promise((resolve) => child.once('exit', resolve));
  return pid;
}

/** 一直在跑的帮手进程（测试收尾时停掉）。 */
function runningHelper(command: string, args: readonly string[]): number {
  const child = spawn(command, args, { stdio: 'ignore' });
  helpers.push(child);
  if (child.pid === undefined) {
    throw new Error(`起不了 ${command}`);
  }
  return child.pid;
}

interface SwapRun {
  readonly mode: 'install' | 'swap-back';
  readonly oldPid: number;
  readonly newApp: string;
  readonly from: string;
  readonly to: string;
  /** 假新版起来时写不写起好标记。 */
  readonly isNewHealthy: boolean;
  /** 有意延后假应用起好，验证成功场景不依赖操作系统在两秒内调度到它。 */
  readonly healthyDelaySeconds?: number;
  /** 失败退回用例的干预必须在假应用准备好、健康等待预算消耗之前完成。 */
  readonly afterReady?: () => void;
}

/** 参数照主进程的拼法（`relayArguments`）拼，脚本和主进程对参数的理解由这里一起钉住；时限改短。 */
function argumentsOf(world: World, run: SwapRun): string[] {
  const running: RunningApp = {
    hostHome: world.home,
    appName: APP_NAME,
    bundleId: 'com.example.fake-atelier',
    version: run.from,
    appBundle: world.currentApp,
    resources: join(world.currentApp, 'Contents', 'Resources'),
    singletonLock: join(world.windowData, 'SingletonLock'),
    updateLog: world.logFile,
    isLaunchedDirectly: true,
    // 换包脚本不核身份（主进程装之前核过了）
    requirement: undefined,
    log: () => undefined,
  };
  return relayArguments(
    running,
    { mode: run.mode, newApp: run.newApp, from: run.from, to: run.to },
    {
      oldPid: run.oldPid,
      timings: { exitWaitSeconds: EXIT_WAIT_SECONDS, healthWaitSeconds: HEALTH_WAIT_SECONDS },
    },
  );
}

/** 照主进程的做法把脚本拷到临时目录再跑（它跑完删掉自己），等它结束，给出退出码。 */
async function runSwap(
  world: World,
  args: readonly string[],
  simulation: {
    /** 换上去的版本：假应用起好后写 ready-<它>，测试时钟据此放行健康等待。 */
    readonly toVersion: string;
    readonly healthyVersion?: string;
    readonly healthyDelaySeconds?: number | undefined;
    readonly afterReady?: (() => void) | undefined;
  },
): Promise<number> {
  const healthyVersion = simulation.healthyVersion ?? '';
  const clock = await startSwapClock({
    root: world.root,
    trialFile: world.paths.trialFile,
    readyFile: join(world.pids, `ready-${simulation.toVersion}`),
    afterReady: simulation.afterReady,
  });
  const copy = join(world.root, `swap-${String(Date.now())}.sh`);
  copyFileSync(SWAP_SCRIPT, copy);
  const child = spawn('/bin/sh', [copy, ...args], {
    stdio: 'ignore',
    env: {
      ...clock.environment,
      OA_FAKE_HEALTHY_DELAY_SECONDS: String(simulation.healthyDelaySeconds ?? 0),
      OA_FAKE_LAUNCHES: world.launches,
      OA_FAKE_PIDS: world.pids,
      OA_FAKE_TRIAL: world.paths.trialFile,
      OA_FAKE_HEALTHY_VERSION: healthyVersion,
      OA_FAKE_HEALTHY_MARKER:
        healthyVersion === '' ? '' : world.paths.healthyMarkerOf(healthyVersion),
    },
  });
  let code: number;
  try {
    code = await new Promise<number>((resolve) =>
      child.once('exit', (exitCode) => resolve(exitCode ?? -1)),
    );
  } finally {
    await clock.close();
  }
  swapDiagnostics = `swap-result.json:\n${diagnosticFile(world.paths.swapResultFile)}\nupdate.log:\n${diagnosticFile(world.logFile)}`;
  expect(clock.errors, '换包测试时钟不应出错').toEqual([]);
  expect(existsSync(copy), '脚本跑完要删掉自己').toBe(false);
  return code;
}

function swap(world: World, run: SwapRun): Promise<number> {
  return runSwap(world, argumentsOf(world, run), {
    toVersion: run.to,
    healthyVersion: run.isNewHealthy ? run.to : '',
    healthyDelaySeconds: run.healthyDelaySeconds,
    afterReady: run.afterReady,
  });
}

function resultOf(world: World): AppInstallResult {
  return appInstallResultSchema.parse(JSON.parse(readFileSync(world.paths.swapResultFile, 'utf8')));
}

function diagnosticFile(path: string): string {
  try {
    return readFileSync(path, 'utf8');
  } catch (error) {
    // 只补断言上下文，不改变退出码判定；文件没生成、读不了都把原因带出来。
    return error instanceof Error ? error.message : String(error);
  }
}

async function eventually(check: () => boolean, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > deadline) {
      return false;
    }
    await sleep(POLL_MS);
  }
  return true;
}

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    // 进程不在了（测试里的都是自己起的，不会是 EPERM）
    return false;
  }
}

function launchedPidOf(world: World, version: string): number {
  return Number.parseInt(readFileSync(join(world.pids, version), 'utf8'), 10);
}

async function install(world: World, overrides: Partial<SwapRun> = {}): Promise<number> {
  return swap(world, {
    mode: 'install',
    oldPid: await exitedPid(),
    newApp: world.paths.stagedAppOf('2.0.0', APP_NAME),
    from: '1.0.0',
    to: '2.0.0',
    isNewHealthy: true,
    ...overrides,
  });
}

/** 中止的共同样子：包没动、没写「试用中」、结果是 aborted 带原因、打开的是旧版。 */
async function expectAborted(world: World, reason: string): Promise<void> {
  expect(versionOf(world.currentApp)).toBe('1.0.0');
  expect(existsSync(world.paths.stagedAppOf('2.0.0', APP_NAME))).toBe(true);
  expect(existsSync(world.paths.trialFile)).toBe(false);
  expect(existsSync(join(world.pids, 'trial-seen-by-1.0.0'))).toBe(false);
  expect(resultOf(world)).toMatchObject({
    mode: 'install',
    outcome: 'aborted',
    from: '1.0.0',
    to: '2.0.0',
    reason,
  });
  expect(await launchesAfter(world, 1)).toEqual(['1.0.0']);
}

describe('装新版', () => {
  test('假应用被延迟超过原来两秒预算才起好：成功路径等就绪后再推进，仍然 installed', async () => {
    const world = makeWorld('1.0.0');
    stage(world, '2.0.0');

    expect(await install(world, { healthyDelaySeconds: HEALTH_WAIT_SECONDS + 1 })).toBe(0);

    expect(resultOf(world).outcome).toBe('installed');
    expect(versionOf(world.currentApp)).toBe('2.0.0');
    expect(existsSync(world.paths.trialFile)).toBe(false);
  });

  test('换上新版并打开，等到起好：当前位置是新版，「上一个」是不带 .app 的 app-<旧版本>，结果 installed', async () => {
    const world = makeWorld('1.0.0');
    stage(world, '2.0.0');

    expect(await install(world)).toBe(0);

    expect(versionOf(world.currentApp)).toBe('2.0.0');
    expect(readdirSync(world.paths.previous)).toEqual(['app-1.0.0']);
    expect(versionOf(world.paths.previousAppOf('1.0.0'))).toBe('1.0.0');
    expect(existsSync(world.paths.stagedAppOf('2.0.0', APP_NAME))).toBe(false);
    expect(await launchesAfter(world, 1)).toEqual(['2.0.0']);
    const result = resultOf(world);
    expect(result).toMatchObject({
      mode: 'install',
      outcome: 'installed',
      from: '1.0.0',
      to: '2.0.0',
    });
    expect(result.reason).toBeUndefined();
    expect(existsSync(world.paths.trialFile), '起好以后删掉「试用中」').toBe(false);
    expect(existsSync(world.paths.healthyMarkerOf('2.0.0'))).toBe(false);
    expect(readFileSync(world.logFile, 'utf8')).toContain('报告起好了');
  });

  test('「试用中」在挪包前已经写好：新版起来时就看得到，写着两个版本和脚本的进程号', async () => {
    const world = makeWorld('1.0.0');
    stage(world, '2.0.0');

    expect(await install(world)).toBe(0);

    const trial: unknown = JSON.parse(
      readFileSync(join(world.pids, 'trial-seen-by-2.0.0'), 'utf8'),
    );
    expect(trial).toMatchObject({
      version: '2.0.0',
      mode: 'install',
      previousVersion: '1.0.0',
      relayPid: expect.any(Number),
    });
  });

  test('已有更旧的「上一个」：先改名挪进 trash，新版打开以后在后台删掉', async () => {
    const world = makeWorld('1.0.0');
    stage(world, '2.0.0');
    makeFakeApp(world.paths.previousAppOf('0.9.0'), '0.9.0');

    expect(await install(world)).toBe(0);

    expect(readdirSync(world.paths.previous)).toEqual(['app-1.0.0']);
    const isTrashGone = await eventually(
      () => readdirSync(world.paths.root).every((entry) => !entry.startsWith(TRASH_PREFIX)),
      BACKGROUND_DELETE_TIMEOUT_MS,
    );
    expect(isTrashGone).toBe(true);
  });

  test('新版时限内没报起好：停掉新版、换回旧版并打开，新包回到 staging，结果 rolled-back', async () => {
    const world = makeWorld('1.0.0');
    stage(world, '2.0.0');

    expect(await install(world, { isNewHealthy: false })).toBe(1);

    expect(versionOf(world.currentApp)).toBe('1.0.0');
    expect(versionOf(world.paths.stagedAppOf('2.0.0', APP_NAME))).toBe('2.0.0');
    expect(readdirSync(world.paths.previous)).toEqual([]);
    expect(await launchesAfter(world, 2)).toEqual(['2.0.0', '1.0.0']);
    expect(isRunning(launchedPidOf(world, '2.0.0')), '没起来的新版要停掉').toBe(false);
    expect(resultOf(world)).toMatchObject({
      mode: 'install',
      outcome: 'rolled-back',
      from: '1.0.0',
      to: '2.0.0',
      reason: '2.0.0 没能起来，已回到 1.0.0',
    });
    expect(existsSync(world.paths.trialFile)).toBe(false);
  });

  test('新包挪不进去：当前版本和更旧的「上一个」都挪回原处，删掉「试用中」，结果 aborted', async () => {
    const world = makeWorld('1.0.0');
    makeFakeApp(world.paths.previousAppOf('0.9.0'), '0.9.0');
    // 没有 staging 里的新包，挪新包那一步就失败

    expect(await install(world)).toBe(1);

    expect(versionOf(world.currentApp)).toBe('1.0.0');
    expect(readdirSync(world.paths.previous)).toEqual(['app-0.9.0']);
    expect(existsSync(world.paths.trialFile)).toBe(false);
    expect(resultOf(world)).toMatchObject({
      outcome: 'aborted',
      reason: '新版本放不进去（看日志里上一行的系统报错）',
    });
    expect(await launchesAfter(world, 1)).toEqual(['1.0.0']);
  });

  test('当前版本挪不走（应用目录写不进）：什么都没动，更旧的「上一个」挪回来，结果 aborted', async () => {
    const world = makeWorld('1.0.0');
    stage(world, '2.0.0');
    makeFakeApp(world.paths.previousAppOf('0.9.0'), '0.9.0');
    chmodSync(world.applications, 0o555);

    expect(await install(world)).toBe(1);

    expect(versionOf(world.currentApp)).toBe('1.0.0');
    expect(readdirSync(world.paths.previous)).toEqual(['app-0.9.0']);
    expect(existsSync(world.paths.stagedAppOf('2.0.0', APP_NAME))).toBe(true);
    expect(existsSync(world.paths.trialFile)).toBe(false);
    expect(resultOf(world)).toMatchObject({
      outcome: 'aborted',
      reason: '当前版本挪不走（看日志里上一行的系统报错）',
    });
  });
});

describe('换包前不满足条件就中止', () => {
  test('旧版一直不退出', async () => {
    const world = makeWorld('1.0.0');
    stage(world, '2.0.0');

    expect(await install(world, { oldPid: runningHelper('/bin/sleep', ['30']) })).toBe(1);

    await expectAborted(world, `旧版 ${String(EXIT_WAIT_SECONDS)} 秒还没退出`);
  });

  test('host.lock 一直没放开（锁里的进程还在、锁是这次开机以后写的）', async () => {
    const world = makeWorld('1.0.0');
    stage(world, '2.0.0');
    const hostPid = runningHelper('/bin/sleep', ['30']);
    writeFileSync(
      join(world.home, 'host.lock'),
      JSON.stringify({
        pid: hostPid,
        startedAt: new Date().toISOString(),
        version: '1.0.0',
        port: 4000,
      }),
    );

    expect(await install(world)).toBe(1);

    await expectAborted(world, `本机 host ${String(EXIT_WAIT_SECONDS)} 秒还没停下`);
  });

  test('单实例锁指向另一个还活着的进程：还有别的窗口开着', async () => {
    const world = makeWorld('1.0.0');
    stage(world, '2.0.0');
    const otherPid = runningHelper('/bin/sleep', ['30']);
    symlinkSync(`this-mac-${String(otherPid)}`, join(world.windowData, 'SingletonLock'));

    expect(await install(world)).toBe(1);

    await expectAborted(world, `还有别的 ${APP_NAME} 窗口开着`);
  });

  test('还有进程在跑这个包的主程序（后面没跟 .js）：还有别的窗口开着', async () => {
    const world = makeWorld('1.0.0');
    stage(world, '2.0.0');
    runningHelper('/bin/sh', [
      join(world.currentApp, 'Contents', 'MacOS', APP_NAME),
      '--some-switch',
    ]);

    expect(await install(world)).toBe(1);

    await expectAborted(world, `还有别的 ${APP_NAME} 窗口开着`);
  });
});

describe('算放开、不算别的窗口的', () => {
  test('锁文件在、锁里的进程已经不在：算放开，照常换', async () => {
    const world = makeWorld('1.0.0');
    stage(world, '2.0.0');
    writeFileSync(
      join(world.home, 'host.lock'),
      JSON.stringify({
        pid: await exitedPid(),
        startedAt: new Date().toISOString(),
        version: '1.0.0',
        port: 4000,
      }),
    );

    expect(await install(world)).toBe(0);
    expect(resultOf(world).outcome).toBe('installed');
  });

  test('锁里的进程号活着、但锁是这次开机以前写的：算放开，照常换', async () => {
    const world = makeWorld('1.0.0');
    stage(world, '2.0.0');
    const reusedPid = runningHelper('/bin/sleep', ['30']);
    writeFileSync(
      join(world.home, 'host.lock'),
      JSON.stringify({
        pid: reusedPid,
        startedAt: '2000-01-01T00:00:00.000Z',
        version: '1.0.0',
        port: 4000,
      }),
    );

    expect(await install(world)).toBe(0);
    expect(resultOf(world).outcome).toBe('installed');
  });

  test('本账号残留的 host（主程序后面跟着 .js）：停掉它，照常换', async () => {
    const world = makeWorld('1.0.0');
    stage(world, '2.0.0');
    const hostScript = join(world.currentApp, 'Contents', 'Resources', 'host.js');
    const leftoverPid = runningHelper('/bin/sh', [
      join(world.currentApp, 'Contents', 'MacOS', APP_NAME),
      hostScript,
    ]);

    expect(await install(world)).toBe(0);

    expect(isRunning(leftoverPid)).toBe(false);
    expect(resultOf(world).outcome).toBe('installed');
    expect(readFileSync(world.logFile, 'utf8')).toContain('停掉残留的 host、supervisor');
  });
});

async function swapBack(world: World, isNewHealthy: boolean): Promise<number> {
  return swap(world, {
    mode: 'swap-back',
    oldPid: await exitedPid(),
    newApp: world.paths.previousAppOf('1.0.0'),
    from: '2.0.0',
    to: '1.0.0',
    isNewHealthy,
  });
}

describe('回到上一个版本（swap-back）', () => {
  test('当前和「上一个」对调，打开上一个版本，结果 installed', async () => {
    const world = makeWorld('2.0.0');
    makeFakeApp(world.paths.previousAppOf('1.0.0'), '1.0.0');

    expect(await swapBack(world, true)).toBe(0);

    expect(versionOf(world.currentApp)).toBe('1.0.0');
    expect(readdirSync(world.paths.previous)).toEqual(['app-2.0.0']);
    expect(await launchesAfter(world, 1)).toEqual(['1.0.0']);
    expect(resultOf(world)).toMatchObject({
      mode: 'swap-back',
      outcome: 'installed',
      from: '2.0.0',
      to: '1.0.0',
    });
    expect(readdirSync(world.paths.root).some((entry) => entry.startsWith(TRASH_PREFIX))).toBe(
      false,
    );
  });

  test('上一个版本时限内没报起好：对调回去，结果 rolled-back，两个版本都还在', async () => {
    const world = makeWorld('2.0.0');
    makeFakeApp(world.paths.previousAppOf('1.0.0'), '1.0.0');

    expect(await swapBack(world, false)).toBe(1);

    expect(versionOf(world.currentApp)).toBe('2.0.0');
    expect(readdirSync(world.paths.previous)).toEqual(['app-1.0.0']);
    expect(await launchesAfter(world, 2)).toEqual(['1.0.0', '2.0.0']);
    expect(resultOf(world)).toMatchObject({ mode: 'swap-back', outcome: 'rolled-back' });
  });
});

/** 装新版、新版不报起好；等它起来以后在 staging 那边动点手脚，再等脚本换回。 */
async function installAndTamper(world: World, tamper: () => void): Promise<number> {
  return install(world, { isNewHealthy: false, afterReady: tamper });
}

describe('换回时原处已经变了', () => {
  test('staging/<版本>/ 整个被清掉了：照样换回，旧版回到原位，不会被挪进坏的新包里', async () => {
    const world = makeWorld('1.0.0');
    stage(world, '2.0.0');

    const code = await installAndTamper(world, () =>
      rmSync(join(world.paths.staging, '2.0.0'), { recursive: true, force: true }),
    );

    expect(code).toBe(1);
    expect(versionOf(world.currentApp)).toBe('1.0.0');
    expect(existsSync(join(world.currentApp, 'app-1.0.0')), '旧版不能被挪进别的包里').toBe(false);
    expect(versionOf(world.paths.stagedAppOf('2.0.0', APP_NAME))).toBe('2.0.0');
    expect(resultOf(world)).toMatchObject({
      outcome: 'rolled-back',
      reason: '2.0.0 没能起来，已回到 1.0.0',
    });
  });

  test('staging 里原处已经有东西了：坏的新包挪进 trash，旧版照样回到原位', async () => {
    const world = makeWorld('1.0.0');
    stage(world, '2.0.0');

    const code = await installAndTamper(world, () =>
      mkdirSync(world.paths.stagedAppOf('2.0.0', APP_NAME), { recursive: true }),
    );

    expect(code).toBe(1);
    expect(versionOf(world.currentApp)).toBe('1.0.0');
    const trashes = readdirSync(world.paths.root).filter((entry) => entry.startsWith(TRASH_PREFIX));
    expect(trashes.map((entry) => versionOf(join(world.paths.root, entry)))).toEqual(['2.0.0']);
    expect(resultOf(world).reason).toBe('2.0.0 没能起来，已回到 1.0.0');
  });

  test('坏的新包哪儿都挪不走（应用目录写不进）：旧版留在「上一个」里不动，原因写明没换回', async () => {
    const world = makeWorld('1.0.0');
    stage(world, '2.0.0');

    const code = await installAndTamper(world, () => chmodSync(world.applications, 0o555));

    expect(code).toBe(1);
    expect(readdirSync(world.paths.previous)).toEqual(['app-1.0.0']);
    expect(versionOf(world.paths.previousAppOf('1.0.0'))).toBe('1.0.0');
    expect(resultOf(world)).toMatchObject({
      outcome: 'rolled-back',
      reason:
        '2.0.0 没能起来，也没能换回 1.0.0：它还在数据目录的 previous 里，照发版说明拖回「应用程序」',
    });
  });
});

describe('路径里有中文和空格（脚本自己用 UTF-8，不靠调用方的环境）', () => {
  const CHINESE_APPLICATIONS = '应用 程序';

  test('还有进程在跑这个包的主程序：认得出来，中止', async () => {
    const world = makeWorld('1.0.0', CHINESE_APPLICATIONS);
    stage(world, '2.0.0');
    runningHelper('/bin/sh', [
      join(world.currentApp, 'Contents', 'MacOS', APP_NAME),
      '--some-switch',
    ]);

    expect(await install(world)).toBe(1);

    await expectAborted(world, `还有别的 ${APP_NAME} 窗口开着`);
  });

  test('新版没报起好：认得出新版的进程、停掉它，换回旧版', async () => {
    const world = makeWorld('1.0.0', CHINESE_APPLICATIONS);
    stage(world, '2.0.0');

    expect(await install(world, { isNewHealthy: false })).toBe(1);

    expect(isRunning(launchedPidOf(world, '2.0.0')), '没起来的新版要停掉').toBe(false);
    expect(versionOf(world.currentApp)).toBe('1.0.0');
    expect(resultOf(world).outcome).toBe('rolled-back');
  });
});

describe('参数', () => {
  test('少了参数、或者不认识的参数：直接退出，不动任何东西', async () => {
    const world = makeWorld('1.0.0');
    stage(world, '2.0.0');
    const run: SwapRun = {
      mode: 'install',
      oldPid: await exitedPid(),
      newApp: world.paths.stagedAppOf('2.0.0', APP_NAME),
      from: '1.0.0',
      to: '2.0.0',
      isNewHealthy: true,
    };
    const complete = argumentsOf(world, run);
    const simulation = { toVersion: run.to };

    expect(await runSwap(world, complete.slice(2), simulation)).toBe(EXIT_USAGE);
    expect(await runSwap(world, [...complete, '--unknown', 'x'], simulation)).toBe(EXIT_USAGE);
    expect(
      await runSwap(
        world,
        complete.map((value) => (value === 'direct' ? 'shell' : value)),
        simulation,
      ),
    ).toBe(EXIT_USAGE);

    expect(versionOf(world.currentApp)).toBe('1.0.0');
    expect(existsSync(world.paths.swapResultFile)).toBe(false);
  });
});
