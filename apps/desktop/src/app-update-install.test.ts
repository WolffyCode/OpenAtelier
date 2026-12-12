import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { appUpdatePaths, TRASH_PREFIX } from '@openatelier/host-core/app-update-install';
import type { InstallConfirmation, PluginHoldAnswer } from '@openatelier/protocol';
import {
  CONFIRM_INSTALL_PATH,
  PLUGIN_HOLD_PATH,
  PLUGIN_RELEASE_PATH,
  prepareShellSocketPath,
} from '@openatelier/host/launcher';
import { afterEach, describe, expect, test } from 'vitest';
import {
  decideInstall,
  decideWithPluginsHeld,
  prepareInstall,
  prepareSwapBack,
  relayArguments,
  type RunningApp,
} from './app-update-install.ts';
import { InstallGate } from './install-gate.ts';

/**
 * 装、退回之前的判断（需求 0226）：位置、再问一次 host、再核一遍包。核包用的是真的 codesign：
 * 包是最小的 ad-hoc 签名应用（主程序是系统的 true）。运行中的应用不签名，就不按身份核（身份核对在 host-core 那边测）。
 */

const APP_NAME = 'Install Decision';
const BUNDLE_ID = 'com.example.openatelier-install-decision';
const CURRENT = '1.0.0-beta';
const NEXT = '1.1.0-beta';
const RELAY_TIMINGS = { exitWaitSeconds: 60, healthWaitSeconds: 90 };
const OK = 200;
const NO_CONTENT = 204;
const NOT_FOUND = 404;
// 起 codesign、plutil 这些进程，机器忙时慢
const SIGNING_TIMEOUT_MS = 30_000;

const roots: string[] = [];
const servers: Server[] = [];

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map((server) => new Promise((resolve) => server.close(resolve))),
  );
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

/** 一个最小的应用包，ad-hoc 签名。 */
function signedApp(path: string, version: string): void {
  mkdirSync(join(path, 'Contents', 'MacOS'), { recursive: true });
  copyFileSync('/usr/bin/true', join(path, 'Contents', 'MacOS', APP_NAME));
  const plist = join(path, 'Contents', 'Info.plist');
  execFileSync('plutil', ['-create', 'xml1', plist]);
  const entries = {
    CFBundleIdentifier: BUNDLE_ID,
    CFBundleExecutable: APP_NAME,
    CFBundlePackageType: 'APPL',
    CFBundleShortVersionString: version,
  };
  for (const [key, value] of Object.entries(entries)) {
    execFileSync('plutil', ['-insert', key, '-string', value, plist]);
  }
  execFileSync('/usr/bin/codesign', ['--force', '--sign', '-', path], { stdio: 'pipe' });
}

function runningAppIn(root: string, overrides: Partial<RunningApp> = {}): RunningApp {
  const appBundle = join(root, 'Applications', `${APP_NAME}.app`);
  mkdirSync(appBundle, { recursive: true });
  const hostHome = join(root, 'home');
  mkdirSync(hostHome, { recursive: true });
  return {
    hostHome,
    appName: APP_NAME,
    bundleId: BUNDLE_ID,
    version: CURRENT,
    appBundle,
    resources: join(appBundle, 'Contents', 'Resources'),
    singletonLock: join(root, 'window-data', 'SingletonLock'),
    updateLog: join(root, 'logs', 'update.log'),
    isLaunchedDirectly: false,
    // 测试包都是 ad-hoc 签的，按包名认身份就能核过；正式包认的是「包名 + 证书」（appRequirementOf）
    requirement: `identifier "${BUNDLE_ID}"`,
    log: () => undefined,
    ...overrides,
  };
}

function newRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'oa-install-'));
  roots.push(root);
  return root;
}

/**
 * 冒充 host.sock：装前再问一次，回给定的回答；给了 `holdAnswer` 才认关、开插件队列那两条（不给就像 0258 以前的 host，
 * 回 404）。记下收到的请求路径，按先后。
 */
async function hostAnswering(
  home: string,
  confirmation: InstallConfirmation,
  holdAnswer?: PluginHoldAnswer,
): Promise<string[]> {
  const requests: string[] = [];
  const server = createServer((request, response) => {
    request.resume();
    request.on('end', () => {
      requests.push(request.url ?? '');
      const hasPluginQueue = holdAnswer !== undefined;
      if (request.url === CONFIRM_INSTALL_PATH) {
        response.writeHead(OK, { 'content-type': 'application/json' });
        response.end(JSON.stringify(confirmation));
      } else if (hasPluginQueue && request.url === PLUGIN_HOLD_PATH) {
        response.writeHead(OK, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ answer: holdAnswer }));
      } else if (hasPluginQueue && request.url === PLUGIN_RELEASE_PATH) {
        response.writeHead(NO_CONTENT).end();
      } else {
        response.writeHead(NOT_FOUND).end();
      }
    });
  });
  servers.push(server);
  const socketPath = await prepareShellSocketPath(home);
  await new Promise<void>((resolve) => server.listen(socketPath, resolve));
  return requests;
}

describe('装下好的版本', () => {
  test(
    '下好了、host 说能装、包核过：给出换包脚本的参数，新包从 staging 里来',
    async () => {
      const app = runningAppIn(newRoot());
      const staged = appUpdatePaths(app.hostHome).stagedAppOf(NEXT, APP_NAME);
      signedApp(staged, '1.1.0');
      await hostAnswering(app.hostHome, { verdict: 'install' });

      expect(await prepareInstall(app, NEXT)).toEqual({
        kind: 'ready',
        relay: { mode: 'install', newApp: staged, from: CURRENT, to: NEXT },
      });
    },
    SIGNING_TIMEOUT_MS,
  );

  test('版本号格式不对（页面给的）：不拿它拼路径，直接不装', async () => {
    const app = runningAppIn(newRoot());

    expect(await prepareInstall(app, '../../../etc')).toEqual({
      kind: 'refused',
      reason: '要装的版本号不对',
    });
  });

  test('staging 里没有这一版：不装，也不去问 host', async () => {
    const app = runningAppIn(newRoot());

    expect(await prepareInstall(app, NEXT)).toEqual({
      kind: 'refused',
      reason: `没有下好的 ${NEXT}`,
    });
  });

  test(
    'host 说撤回了、有更新的：不装，带上原因',
    async () => {
      const withdrawn = runningAppIn(newRoot());
      signedApp(appUpdatePaths(withdrawn.hostHome).stagedAppOf(NEXT, APP_NAME), '1.1.0');
      await hostAnswering(withdrawn.hostHome, { verdict: 'withdrawn', reason: '会清空画布' });
      expect(await prepareInstall(withdrawn, NEXT)).toEqual({
        kind: 'refused',
        reason: `${NEXT} 已撤回：会清空画布`,
      });

      const newer = runningAppIn(newRoot());
      signedApp(appUpdatePaths(newer.hostHome).stagedAppOf(NEXT, APP_NAME), '1.1.0');
      await hostAnswering(newer.hostHome, { verdict: 'newer', reason: '出了 1.2.0-beta' });
      expect(await prepareInstall(newer, NEXT)).toEqual({
        kind: 'refused',
        reason: '出了 1.2.0-beta',
      });
    },
    SIGNING_TIMEOUT_MS,
  );

  test(
    'host 不在（连不上 host.sock）：按上次核过的装，记一条',
    async () => {
      const logs: string[] = [];
      const app = runningAppIn(newRoot(), { log: (message) => logs.push(message) });
      signedApp(appUpdatePaths(app.hostHome).stagedAppOf(NEXT, APP_NAME), '1.1.0');

      const decision = await prepareInstall(app, NEXT);

      expect(decision.kind).toBe('ready');
      expect(logs.join('\n')).toContain(`拿不到最新的总清单，按上次核过的装 ${NEXT}`);
    },
    SIGNING_TIMEOUT_MS,
  );

  test(
    '包里的版本跟要装的对不上：不装，原因照核包给的',
    async () => {
      const app = runningAppIn(newRoot());
      signedApp(appUpdatePaths(app.hostHome).stagedAppOf(NEXT, APP_NAME), '9.9.9');
      await hostAnswering(app.hostHome, { verdict: 'install' });

      expect(await prepareInstall(app, NEXT)).toEqual({
        kind: 'refused',
        reason: '安装包版本与发布信息不一致',
      });
    },
    SIGNING_TIMEOUT_MS,
  );

  test(
    '运行中的应用认不出身份（没有正式签名）：不装，不去核包',
    async () => {
      const app = runningAppIn(newRoot(), { requirement: undefined });
      signedApp(appUpdatePaths(app.hostHome).stagedAppOf(NEXT, APP_NAME), '1.1.0');
      await hostAnswering(app.hostHome, { verdict: 'install' });

      expect(await prepareInstall(app, NEXT)).toEqual({
        kind: 'refused',
        reason: '这个版本没有正式签名，不能自动更新，请去 GitHub 手动下载',
      });
    },
    SIGNING_TIMEOUT_MS,
  );

  test(
    '新包签名的身份跟运行中的应用认的不一样：不装',
    async () => {
      const app = runningAppIn(newRoot(), { requirement: 'identifier "com.example.someone-else"' });
      signedApp(appUpdatePaths(app.hostHome).stagedAppOf(NEXT, APP_NAME), '1.1.0');
      await hostAnswering(app.hostHome, { verdict: 'install' });

      expect(await prepareInstall(app, NEXT)).toEqual({
        kind: 'refused',
        reason: '安装包签名校验失败：不是同一个身份签的',
      });
    },
    SIGNING_TIMEOUT_MS,
  );

  test(
    '应用在系统的临时位置跑（没拖进「应用程序」）：不装',
    async () => {
      const root = newRoot();
      const translocated = join(root, 'AppTranslocation', 'x', `${APP_NAME}.app`);
      mkdirSync(translocated, { recursive: true });
      const app = runningAppIn(root, { appBundle: translocated });
      signedApp(appUpdatePaths(app.hostHome).stagedAppOf(NEXT, APP_NAME), '1.1.0');
      await hostAnswering(app.hostHome, { verdict: 'install' });

      expect(await prepareInstall(app, NEXT)).toEqual({
        kind: 'refused',
        reason: `先把 ${APP_NAME} 拖进「应用程序」文件夹再更新`,
      });
    },
    SIGNING_TIMEOUT_MS,
  );
});

describe('换包前先关插件队列（需求 0258）', () => {
  test(
    '关上了、能装：先关队列再问能不能装，要装就一直关着，不打开',
    async () => {
      const app = runningAppIn(newRoot());
      signedApp(appUpdatePaths(app.hostHome).stagedAppOf(NEXT, APP_NAME), '1.1.0');
      const requests = await hostAnswering(app.hostHome, { verdict: 'install' }, 'held');

      expect((await prepareInstall(app, NEXT)).kind).toBe('ready');
      expect(requests).toEqual([PLUGIN_HOLD_PATH, CONFIRM_INSTALL_PATH]);
    },
    SIGNING_TIMEOUT_MS,
  );

  test('有插件正在换：不装，不再问能不能装，也不用打开', async () => {
    const app = runningAppIn(newRoot());
    signedApp(appUpdatePaths(app.hostHome).stagedAppOf(NEXT, APP_NAME), '1.1.0');
    const requests = await hostAnswering(app.hostHome, { verdict: 'install' }, 'busy');

    expect(await prepareInstall(app, NEXT)).toEqual({
      kind: 'refused',
      reason: '插件正在更新，稍后再装',
    });
    expect(requests).toEqual([PLUGIN_HOLD_PATH]);
  });

  test(
    '关上以后判下来不装（撤回了、包没核过）：打开队列',
    async () => {
      const withdrawn = runningAppIn(newRoot());
      signedApp(appUpdatePaths(withdrawn.hostHome).stagedAppOf(NEXT, APP_NAME), '1.1.0');
      const withdrawnRequests = await hostAnswering(
        withdrawn.hostHome,
        { verdict: 'withdrawn', reason: '会清空画布' },
        'held',
      );
      expect((await prepareInstall(withdrawn, NEXT)).kind).toBe('refused');
      expect(withdrawnRequests).toEqual([
        PLUGIN_HOLD_PATH,
        CONFIRM_INSTALL_PATH,
        PLUGIN_RELEASE_PATH,
      ]);

      const mismatched = runningAppIn(newRoot());
      signedApp(appUpdatePaths(mismatched.hostHome).stagedAppOf(NEXT, APP_NAME), '9.9.9');
      const mismatchedRequests = await hostAnswering(
        mismatched.hostHome,
        { verdict: 'install' },
        'held',
      );
      expect(await prepareInstall(mismatched, NEXT)).toEqual({
        kind: 'refused',
        reason: '安装包版本与发布信息不一致',
      });
      expect(mismatchedRequests).toEqual([
        PLUGIN_HOLD_PATH,
        CONFIRM_INSTALL_PATH,
        PLUGIN_RELEASE_PATH,
      ]);
    },
    SIGNING_TIMEOUT_MS,
  );

  test(
    '位置不对：先挡下，不去关插件队列',
    async () => {
      const root = newRoot();
      const translocated = join(root, 'AppTranslocation', 'x', `${APP_NAME}.app`);
      mkdirSync(translocated, { recursive: true });
      const app = runningAppIn(root, { appBundle: translocated });
      signedApp(appUpdatePaths(app.hostHome).stagedAppOf(NEXT, APP_NAME), '1.1.0');
      const requests = await hostAnswering(app.hostHome, { verdict: 'install' }, 'held');

      expect((await prepareInstall(app, NEXT)).kind).toBe('refused');
      expect(requests).toEqual([]);
    },
    SIGNING_TIMEOUT_MS,
  );

  test(
    'host 没有这条路由（0258 以前的 host）：记一条，照装',
    async () => {
      const logs: string[] = [];
      const app = runningAppIn(newRoot(), { log: (message) => logs.push(message) });
      signedApp(appUpdatePaths(app.hostHome).stagedAppOf(NEXT, APP_NAME), '1.1.0');
      await hostAnswering(app.hostHome, { verdict: 'install' });

      expect((await prepareInstall(app, NEXT)).kind).toBe('ready');
      expect(logs.join('\n')).toContain(
        '换包前没能关上插件队列，照装：host 没回插件队列关没关上：回 404，没有这条路由（0258 以前的 host）',
      );
    },
    SIGNING_TIMEOUT_MS,
  );

  test(
    'host 不在（连不上 host.sock）：日志写明是连不上，照装',
    async () => {
      const logs: string[] = [];
      const app = runningAppIn(newRoot(), { log: (message) => logs.push(message) });
      signedApp(appUpdatePaths(app.hostHome).stagedAppOf(NEXT, APP_NAME), '1.1.0');

      expect((await prepareInstall(app, NEXT)).kind).toBe('ready');
      expect(logs.join('\n')).toContain('换包前没能关上插件队列，照装：连不上 host.sock');
    },
    SIGNING_TIMEOUT_MS,
  );

  test(
    '回到上一个版本：同样先关；有插件正在换不退，包没核过打开队列',
    async () => {
      const busy = runningAppIn(newRoot(), { version: NEXT });
      signedApp(appUpdatePaths(busy.hostHome).previousAppOf(CURRENT), '1.0.0');
      const busyRequests = await hostAnswering(busy.hostHome, { verdict: 'install' }, 'busy');
      expect(await prepareSwapBack(busy, { version: CURRENT, canvasFormat: 1 })).toEqual({
        kind: 'refused',
        reason: '插件正在更新，稍后再装',
      });
      expect(busyRequests).toEqual([PLUGIN_HOLD_PATH]);

      const broken = runningAppIn(newRoot(), { version: NEXT });
      signedApp(appUpdatePaths(broken.hostHome).previousAppOf(CURRENT), '9.9.9');
      const brokenRequests = await hostAnswering(broken.hostHome, { verdict: 'install' }, 'held');
      expect((await prepareSwapBack(broken, { version: CURRENT, canvasFormat: 1 })).kind).toBe(
        'refused',
      );
      expect(brokenRequests).toEqual([PLUGIN_HOLD_PATH, PLUGIN_RELEASE_PATH]);
    },
    SIGNING_TIMEOUT_MS,
  );
});

describe('没关上、判的时候抛错（需求 0258 审核 S1、S3）', () => {
  test(
    '没关上（0258 以前的 host 回 404）、判下来不装：不去打开，日志里不出「没能打开」',
    async () => {
      const logs: string[] = [];
      const app = runningAppIn(newRoot(), { log: (message) => logs.push(message) });
      signedApp(appUpdatePaths(app.hostHome).stagedAppOf(NEXT, APP_NAME), '9.9.9');
      const requests = await hostAnswering(app.hostHome, { verdict: 'install' });

      expect((await prepareInstall(app, NEXT)).kind).toBe('refused');
      expect(requests).toEqual([PLUGIN_HOLD_PATH, CONFIRM_INSTALL_PATH]);
      expect(logs.join('\n')).not.toContain('没能打开插件队列');
    },
    SIGNING_TIMEOUT_MS,
  );

  test('关上以后判的时候抛错：打开队列，错照样抛出去', async () => {
    const app = runningAppIn(newRoot());
    const requests = await hostAnswering(app.hostHome, { verdict: 'install' }, 'held');

    await expect(
      decideWithPluginsHeld(app, () => Promise.reject(new Error('核包时出了意外'))),
    ).rejects.toThrow('核包时出了意外');
    expect(requests).toEqual([PLUGIN_HOLD_PATH, PLUGIN_RELEASE_PATH]);
  });
});

describe('判这次装不装：闸门和插件队列（需求 0226、0258）', () => {
  test(
    '判的时候用户按了 ⌘Q（闸门关上）：这次不装，关上的插件队列打开',
    async () => {
      const app = runningAppIn(newRoot());
      signedApp(appUpdatePaths(app.hostHome).stagedAppOf(NEXT, APP_NAME), '1.1.0');
      const requests = await hostAnswering(app.hostHome, { verdict: 'install' }, 'held');
      const gate = new InstallGate();

      const start = await decideInstall({
        gate,
        runningApp: () => Promise.resolve(app),
        decide: async (running) => {
          const decision = await prepareInstall(running, NEXT);
          gate.close();
          return decision;
        },
      });

      expect(start).toEqual({ kind: 'refused', reason: '应用正在退出，这次不装' });
      expect(requests).toEqual([PLUGIN_HOLD_PATH, CONFIRM_INSTALL_PATH, PLUGIN_RELEASE_PATH]);
    },
    SIGNING_TIMEOUT_MS,
  );

  test('已经在判（第二次点）：什么都不发，回闸门给的原因', async () => {
    const app = runningAppIn(newRoot());
    const requests = await hostAnswering(app.hostHome, { verdict: 'install' }, 'held');
    const gate = new InstallGate();
    gate.claim();

    const start = await decideInstall({
      gate,
      runningApp: () => Promise.resolve(app),
      decide: (running) => prepareInstall(running, NEXT),
    });

    expect(start).toEqual({ kind: 'refused', reason: '正在准备安装，请稍候' });
    expect(requests).toEqual([]);
  });

  test(
    '判下来要装：给出应用和换包参数，队列一直关着，闸门之后再也占不上',
    async () => {
      const app = runningAppIn(newRoot());
      const staged = appUpdatePaths(app.hostHome).stagedAppOf(NEXT, APP_NAME);
      signedApp(staged, '1.1.0');
      const requests = await hostAnswering(app.hostHome, { verdict: 'install' }, 'held');
      const gate = new InstallGate();

      const start = await decideInstall({
        gate,
        runningApp: () => Promise.resolve(app),
        decide: (running) => prepareInstall(running, NEXT),
      });

      expect(start).toEqual({
        kind: 'ready',
        app,
        relay: { mode: 'install', newApp: staged, from: CURRENT, to: NEXT },
      });
      expect(requests).toEqual([PLUGIN_HOLD_PATH, CONFIRM_INSTALL_PATH]);
      expect(gate.claim()).toBe('正在装，应用马上就退出');
    },
    SIGNING_TIMEOUT_MS,
  );

  test('判下来不装：记一条「不装」，闸门放开，下次还能点', async () => {
    const logs: string[] = [];
    const app = runningAppIn(newRoot(), { log: (message) => logs.push(message) });
    const gate = new InstallGate();

    const start = await decideInstall({
      gate,
      runningApp: () => Promise.resolve(app),
      decide: (running) => prepareInstall(running, NEXT),
    });

    expect(start).toEqual({ kind: 'refused', reason: `没有下好的 ${NEXT}` });
    expect(logs).toContain(`不装：没有下好的 ${NEXT}`);
    expect(gate.claim()).toBeUndefined();
  });
});

describe('回到上一个版本', () => {
  test('没有「上一个」：不退，给出去哪下载', async () => {
    const app = runningAppIn(newRoot());

    expect(await prepareSwapBack(app, undefined)).toEqual({
      kind: 'refused',
      reason: '没有上一个版本，去 GitHub 上下载旧版本',
    });
  });

  test(
    '有「上一个」、包核过：给出 swap-back 的参数，新包就是「上一个」',
    async () => {
      const app = runningAppIn(newRoot(), { version: NEXT });
      const previous = appUpdatePaths(app.hostHome).previousAppOf(CURRENT);
      signedApp(previous, '1.0.0');

      expect(await prepareSwapBack(app, { version: CURRENT, canvasFormat: 1 })).toEqual({
        kind: 'ready',
        relay: { mode: 'swap-back', newApp: previous, from: NEXT, to: CURRENT },
      });
    },
    SIGNING_TIMEOUT_MS,
  );
});

describe('换包脚本的参数', () => {
  test('文件名按 appUpdatePaths 算好；正式包经 open 打开，测试包直接执行；trash 目录每次不同', () => {
    const app = runningAppIn(newRoot());
    const paths = appUpdatePaths(app.hostHome);
    const relay = { mode: 'install', newApp: 'new.app', from: CURRENT, to: NEXT } as const;

    const args = relayArguments(app, relay, { oldPid: 4321, timings: RELAY_TIMINGS });
    const option = (name: string): string | undefined => args[args.indexOf(`--${name}`) + 1];

    expect(option('old-pid')).toBe('4321');
    expect(option('previous-app')).toBe(paths.previousAppOf(CURRENT));
    expect(option('healthy-marker')).toBe(paths.healthyMarkerOf(NEXT));
    expect(option('host-lock')).toBe(join(app.hostHome, 'host.lock'));
    expect(option('launch')).toBe('open');
    expect(option('exit-wait-seconds')).toBe('60');
    expect(option('health-wait-seconds')).toBe('90');
    expect(option('trash-dir')?.startsWith(join(paths.root, TRASH_PREFIX))).toBe(true);
    const run = { oldPid: 1, timings: RELAY_TIMINGS };
    expect(relayArguments(app, relay, run)).not.toEqual(relayArguments(app, relay, run));
    const direct = relayArguments({ ...app, isLaunchedDirectly: true }, relay, run);
    expect(direct[direct.indexOf('--launch') + 1]).toBe('direct');
  });
});
