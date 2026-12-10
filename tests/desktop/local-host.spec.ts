// Mac 客户端拉起本机 host（需求 0037）：拉起的是正式入口，内部引擎也在后台起来，数据都在这条用例的 OPENATELIER_HOME 里。
import { access, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { DesktopUnderTest } from './desktop-app.ts';

const desktop = new DesktopUnderTest();

test.beforeEach(() => desktop.setUp());
test.afterEach(() => desktop.tearDown());

// 拉起 host、退避重启，机器忙时要十几秒
const HOST_WAIT = { timeout: 60_000 };

interface LocalHostState {
  readonly isLocal: boolean;
  readonly state: string;
  readonly hostId: string | null;
  readonly hostEpoch: string | null;
}

function localHostsOf(window: Page): Promise<LocalHostState[]> {
  return window.evaluate(() =>
    (globalThis.openatelierTest?.hosts.list() ?? []).map(
      ({ isLocal, state, hostId, hostEpoch }) => ({ isLocal, state, hostId, hostEpoch }),
    ),
  );
}

// 页面构建写在产物旁边的 app.json（需求 0182）
const APP_INFO = new URL('../../apps/web/dist/app.json', import.meta.url);

async function hostLockOf(home: string): Promise<object> {
  return Object(JSON.parse(await readFile(join(home, 'host.lock'), 'utf8')));
}

async function hostPidOf(home: string): Promise<number> {
  return Number(Reflect.get(await hostLockOf(home), 'pid'));
}

function isPidRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    // 发不了信号就是进程不在了
    return false;
  }
}

test('启动后拉起本机 host，页面经 preload 拿到地址和凭据连上；退出客户端时 host 跟着停干净', async () => {
  const { app, window } = await desktop.launchWithTestHook();
  await expect
    .poll(() => localHostsOf(window), HOST_WAIT)
    .toEqual([expect.objectContaining({ isLocal: true, state: 'online' })]);
  const pid = await hostPidOf(desktop.home);
  expect(isPidRunning(pid)).toBe(true);
  await desktop.quit(app);
  expect(isPidRunning(pid)).toBe(false);
  await expect(access(join(desktop.home, 'host.lock'))).rejects.toThrow('ENOENT');
});

test('主进程把 app.json 里的版本交给 host：host 记在锁里的就是它（需求 0182）', async () => {
  const { app, window } = await desktop.launchWithTestHook();
  await expect
    .poll(() => localHostsOf(window), HOST_WAIT)
    .toEqual([expect.objectContaining({ isLocal: true, state: 'online' })]);
  const appInfo: unknown = JSON.parse(await readFile(APP_INFO, 'utf8'));
  expect(Reflect.get(await hostLockOf(desktop.home), 'version')).toBe(
    Reflect.get(Object(appInfo), 'version'),
  );
  await desktop.quit(app);
});

test('杀掉 host：主进程重新拉起它，页面先断开、再自己回到在线，hostId 不变、换了一次启动', async () => {
  const { app, window } = await desktop.launchWithTestHook();
  await expect
    .poll(() => localHostsOf(window), HOST_WAIT)
    .toEqual([expect.objectContaining({ state: 'online' })]);
  const [before] = await localHostsOf(window);
  process.kill(await hostPidOf(desktop.home), 'SIGKILL');
  await expect
    .poll(async () => (await localHostsOf(window))[0]?.state, HOST_WAIT)
    .not.toBe('online');
  await expect
    .poll(() => localHostsOf(window), HOST_WAIT)
    .toEqual([expect.objectContaining({ state: 'online', hostId: before?.hostId })]);
  const [after] = await localHostsOf(window);
  expect(after?.hostEpoch).not.toBe(before?.hostEpoch);
  await desktop.quit(app);
});
