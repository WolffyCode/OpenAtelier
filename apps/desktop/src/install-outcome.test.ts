import { type ChildProcess, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { appUpdatePaths, TRASH_PREFIX } from '@openatelier/host-core/app-update-install';
import { INSTALL_RESULT_PATH, prepareShellSocketPath } from '@openatelier/host/launcher';
import { type AppInstallResult, appInstallResultSchema } from '@openatelier/protocol';
import { afterEach, describe, expect, test } from 'vitest';
import { settleAfterStart, type StartupSignals } from './install-outcome.ts';

/**
 * 启动时收换包结果（需求 0226）：host 用一个冒充 host.sock 的小服务代替，记下交上来的结果。
 */

const VERSION = '1.1.0-beta';
const PREVIOUS = '1.0.0-beta';
const NO_CONTENT = 204;
const NOT_FOUND = 404;
const POLL_MS = 50;
const WAIT_TIMEOUT_MS = 5_000;

const roots: string[] = [];
const servers: Server[] = [];
const helpers: ChildProcess[] = [];

afterEach(async () => {
  for (const helper of helpers.splice(0)) {
    helper.kill('SIGKILL');
  }
  await Promise.all(
    servers.splice(0).map((server) => new Promise((resolve) => server.close(resolve))),
  );
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

interface Setup {
  readonly home: string;
  readonly paths: ReturnType<typeof appUpdatePaths>;
  readonly logs: string[];
}

function setup(): Setup {
  const home = mkdtempSync(join(tmpdir(), 'oa-outcome-'));
  roots.push(home);
  const paths = appUpdatePaths(home);
  mkdirSync(paths.root, { recursive: true });
  return { home, paths, logs: [] };
}

/** 冒充 host.sock：收下换包结果（`isAccepting` 为 false 时回 404，当 0225 还没接上）。 */
async function fakeHost(home: string, isAccepting = true): Promise<AppInstallResult[]> {
  const received: AppInstallResult[] = [];
  const server = createServer((request, response) => {
    let body = '';
    request.setEncoding('utf8');
    request.on('data', (chunk: string) => {
      body += chunk;
    });
    request.on('end', () => {
      if (!isAccepting || request.url !== INSTALL_RESULT_PATH) {
        response.writeHead(NOT_FOUND).end();
        return;
      }
      received.push(appInstallResultSchema.parse(JSON.parse(body)));
      response.writeHead(NO_CONTENT).end();
    });
  });
  servers.push(server);
  const socketPath = await prepareShellSocketPath(home);
  await new Promise<void>((resolve) => server.listen(socketPath, resolve));
  return received;
}

function signals(overrides: Partial<StartupSignals> = {}): StartupSignals {
  return {
    hostReady: Promise.resolve(),
    workbenchReady: Promise.resolve(),
    skipHealthyVersion: undefined,
    ...overrides,
  };
}

function settle(setupState: Setup, startup: StartupSignals = signals()): Promise<void> {
  return settleAfterStart(
    {
      hostHome: setupState.home,
      version: VERSION,
      log: (message) => setupState.logs.push(message),
    },
    startup,
  );
}

function writeResult(paths: Setup['paths'], result: Partial<AppInstallResult>): void {
  writeFileSync(
    paths.swapResultFile,
    JSON.stringify({
      format: 1,
      mode: 'install',
      outcome: 'installed',
      from: PREVIOUS,
      to: VERSION,
      at: '2026-12-10T08:00:00Z',
      ...result,
    }),
  );
}

/** 换包脚本写的「试用中」；不给 startedAt 就是现在写的。 */
function writeTrial(
  paths: Setup['paths'],
  trial: { readonly version: string; readonly relayPid: number; readonly startedAt?: string },
): void {
  const { version, relayPid, startedAt = new Date().toISOString() } = trial;
  writeFileSync(
    paths.trialFile,
    JSON.stringify({ mode: 'install', version, previousVersion: PREVIOUS, startedAt, relayPid }),
  );
}

/** 下载、解压、trash 各放一点东西。 */
function leaveDownloads(paths: Setup['paths']): string {
  mkdirSync(paths.downloads, { recursive: true });
  writeFileSync(join(paths.downloads, 'a.zip'), 'zip');
  mkdirSync(paths.staging, { recursive: true });
  const trash = join(paths.root, `${TRASH_PREFIX}abc`);
  mkdirSync(trash);
  return trash;
}

async function exitedPid(): Promise<number> {
  const child = spawn('/usr/bin/true');
  if (child.pid === undefined) {
    throw new Error('起不了 /usr/bin/true');
  }
  const { pid } = child;
  await new Promise((resolve) => child.once('exit', resolve));
  return pid;
}

function runningPid(): number {
  const child = spawn('/bin/sleep', ['30'], { stdio: 'ignore' });
  helpers.push(child);
  if (child.pid === undefined) {
    throw new Error('起不了 /bin/sleep');
  }
  return child.pid;
}

async function eventually(check: () => boolean): Promise<void> {
  const deadline = Date.now() + WAIT_TIMEOUT_MS;
  while (!check()) {
    if (Date.now() > deadline) {
      throw new Error('等不到');
    }
    await sleep(POLL_MS);
  }
}

describe('交上次换包的结果', () => {
  test('有结果：交给 host、删掉结果文件；不是中止的，清掉下载、解压和 trash', async () => {
    const state = setup();
    const received = await fakeHost(state.home);
    writeResult(state.paths, { outcome: 'rolled-back', reason: '1.1.0-beta 没能起来' });
    const trash = leaveDownloads(state.paths);

    await settle(state);

    expect(received).toEqual([
      expect.objectContaining({ outcome: 'rolled-back', reason: '1.1.0-beta 没能起来' }),
    ]);
    expect(existsSync(state.paths.swapResultFile)).toBe(false);
    expect([state.paths.downloads, state.paths.staging, trash].map(existsSync)).toEqual([
      false,
      false,
      false,
    ]);
  });

  test('回到上一个版本的：只清 trash，下好的包留着（可能是另一个还没装的新版）', async () => {
    const state = setup();
    await fakeHost(state.home);
    writeResult(state.paths, { mode: 'swap-back', from: VERSION, to: PREVIOUS });
    const trash = leaveDownloads(state.paths);

    await settle(state);

    expect(existsSync(join(state.paths.downloads, 'a.zip'))).toBe(true);
    expect(existsSync(trash)).toBe(false);
  });

  test('中止的：交给 host，下好的包留着，可以再装', async () => {
    const state = setup();
    const received = await fakeHost(state.home);
    writeResult(state.paths, { outcome: 'aborted', reason: '还有别的窗口开着' });
    leaveDownloads(state.paths);

    await settle(state);

    expect(received).toHaveLength(1);
    expect(existsSync(join(state.paths.downloads, 'a.zip'))).toBe(true);
  });

  test('host 没收下（还没接上、或者出错）：结果文件留着，下次启动再交', async () => {
    const state = setup();
    await fakeHost(state.home, false);
    writeResult(state.paths, {});

    await settle(state);

    expect(existsSync(state.paths.swapResultFile)).toBe(true);
    expect(state.logs.join('\n')).toContain('下次启动再交');
  });

  test('结果文件认不出：当没有，删掉，不交', async () => {
    const state = setup();
    const received = await fakeHost(state.home);
    writeFileSync(state.paths.swapResultFile, '{"format":2}');

    await settle(state);

    expect(received).toEqual([]);
    expect(existsSync(state.paths.swapResultFile)).toBe(false);
  });

  test('host 没起来：什么都不做，结果留着', async () => {
    const state = setup();
    writeResult(state.paths, {});

    await expect(
      settle(state, signals({ hostReady: Promise.reject(new Error('起不来')) })),
    ).rejects.toThrow('起不来');

    expect(existsSync(state.paths.swapResultFile)).toBe(true);
  });
});

describe('这一版在试用中', () => {
  test('等工作台起来才写起好标记；换包脚本还在就等它写结果，再交给 host', async () => {
    const state = setup();
    const received = await fakeHost(state.home);
    writeTrial(state.paths, { version: VERSION, relayPid: runningPid() });
    const { promise: workbenchReady, resolve: mountWorkbench } = Promise.withResolvers<void>();

    const settled = settle(state, signals({ workbenchReady }));
    await sleep(POLL_MS * 4);
    expect(existsSync(state.paths.healthyMarkerOf(VERSION)), '工作台还没起来').toBe(false);
    mountWorkbench();
    await eventually(() => existsSync(state.paths.healthyMarkerOf(VERSION)));
    // 换包脚本看到标记以后写结果、删「试用中」
    writeResult(state.paths, {});
    await settled;

    expect(received).toEqual([expect.objectContaining({ outcome: 'installed', to: VERSION })]);
    expect(existsSync(state.paths.swapResultFile)).toBe(false);
  });

  test('换包脚本已经不在了（换到一半关机）：自己判装上了，删掉「试用中」和标记，交给 host', async () => {
    const state = setup();
    const received = await fakeHost(state.home);
    writeTrial(state.paths, { version: VERSION, relayPid: await exitedPid() });

    await settle(state);

    expect(received).toEqual([
      expect.objectContaining({
        mode: 'install',
        outcome: 'installed',
        from: PREVIOUS,
        to: VERSION,
      }),
    ]);
    expect(readdirSync(state.paths.root)).toEqual([]);
  });

  test('「试用中」是开机以前写的：进程号再像活着也是别人的，当换包脚本已经不在，自己判', async () => {
    const state = setup();
    const received = await fakeHost(state.home);
    writeTrial(state.paths, {
      version: VERSION,
      relayPid: runningPid(),
      startedAt: '2000-01-01T00:00:00.000Z',
    });

    await settle(state);

    expect(received).toEqual([expect.objectContaining({ outcome: 'installed', to: VERSION })]);
  });

  test('测试开关指定这一版不报起好：不写标记', async () => {
    const state = setup();
    await fakeHost(state.home);
    writeTrial(state.paths, { version: VERSION, relayPid: runningPid() });

    await settle(state, signals({ skipHealthyVersion: VERSION }));

    expect(existsSync(state.paths.healthyMarkerOf(VERSION))).toBe(false);
  });

  test('「试用中」写的是别的版本：换包脚本不在了就删掉；还在就不动', async () => {
    const stale = setup();
    await fakeHost(stale.home);
    writeTrial(stale.paths, { version: '9.0.0-beta', relayPid: await exitedPid() });
    await settle(stale);
    expect(existsSync(stale.paths.trialFile)).toBe(false);

    const busy = setup();
    await fakeHost(busy.home);
    writeTrial(busy.paths, { version: '9.0.0-beta', relayPid: runningPid() });
    await settle(busy);
    expect(existsSync(busy.paths.trialFile)).toBe(true);
    expect(existsSync(busy.paths.healthyMarkerOf(VERSION))).toBe(false);
  });
});
