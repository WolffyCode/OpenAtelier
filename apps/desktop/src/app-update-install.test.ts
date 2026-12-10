import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { appUpdatePaths, TRASH_PREFIX } from '@openatelier/host-core/app-update-install';
import type { InstallConfirmation } from '@openatelier/protocol';
import { afterEach, describe, expect, test } from 'vitest';
import {
  prepareInstall,
  prepareSwapBack,
  relayArguments,
  type RunningApp,
} from './app-update-install.ts';

/**
 * 装、退回之前的判断（需求 0226）：位置、再问一次 host、再核一遍包。核包用的是真的 codesign：
 * 包是最小的 ad-hoc 签名应用（主程序是系统的 true）。运行中的应用不签名，就不按身份核（身份核对在 host-core 那边测）。
 */

const APP_NAME = 'Install Decision';
const BUNDLE_ID = 'com.example.openatelier-install-decision';
const CURRENT = '1.0.0-beta';
const NEXT = '1.1.0-beta';
const RELAY_TIMINGS = { exitWaitSeconds: 60, healthWaitSeconds: 90 };
const CONFIRM_INSTALL_PATH = '/app-update/confirm-install';
const OK = 200;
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

/** 冒充 host.sock：装前再问一次，回给定的回答。 */
async function hostAnswering(home: string, confirmation: InstallConfirmation): Promise<void> {
  const server = createServer((request, response) => {
    request.resume();
    request.on('end', () => {
      if (request.url !== CONFIRM_INSTALL_PATH) {
        response.writeHead(NOT_FOUND).end();
        return;
      }
      response.writeHead(OK, { 'content-type': 'application/json' });
      response.end(JSON.stringify(confirmation));
    });
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(join(home, 'host.sock'), resolve));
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
