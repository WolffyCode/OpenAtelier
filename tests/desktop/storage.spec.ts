import type { TestTabSnapshot } from '@openatelier/testkit';
import { FLUSH_TIMEOUT_MS } from '@openatelier/web/desktop-bridge';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { DESKTOP_DATA_DIRECTORY, DesktopUnderTest } from './desktop-app.ts';

// 需求 0004 技术验证第二项：页面从注册成 standard、secure 的 openatelier:// 加载，IndexedDB 落在应用的数据目录里

const NOTE_CARD = 'alice.test-cards/note';
// 页面故意晚一点回复：明显大于测量噪声，又远小于主进程最多等的 FLUSH_TIMEOUT_MS
const SLOW_REPLY_MS = 800;
// 计时器不会提前触发，下限只留一点余量；上限放宽，机器忙时关窗口本身也会变慢
const TIMER_TOLERANCE_MS = 100;
const BUSY_MACHINE_FACTOR = 2;
const desktop = new DesktopUnderTest();

test.beforeEach(() => desktop.setUp());
test.afterEach(() => desktop.tearDown());

async function createNote(window: Page): Promise<string> {
  const created = await window.evaluate(
    (cardType) => globalThis.openatelierTest?.createCard(cardType),
    NOTE_CARD,
  );
  if (created === undefined) {
    throw new Error('便签没建出来');
  }
  return created.tabId;
}

function noteState(window: Page, tabId: string): Promise<TestTabSnapshot['state']> {
  return window.evaluate((id) => globalThis.openatelierTest?.tab(id)?.state, tabId);
}

// 页面转成隐藏时自己也会冲刷（visibilitychange），退出应用时它也会触发；不拦掉，主进程的通知坏了这条用例照样过。
// 在 window 的捕获阶段拦，页面挂在 document 上的监听就收不到
function blockHiddenFlush(page: Page): Promise<void> {
  return page.evaluate(() => {
    globalThis.addEventListener('visibilitychange', (event) => event.stopImmediatePropagation(), {
      capture: true,
    });
  });
}

// 写字和退出在主进程里接着做，中间不经过测试进程：退出时一定还在 300 毫秒的防抖里。
// 退出放到下一轮事件循环，让这次 evaluate 先把结果交回来
async function writeThenQuit(app: ElectronApplication, tabId: string, text: string): Promise<void> {
  await app.evaluate(
    async ({ app: electronApp, BrowserWindow }, [id, content]) => {
      const [mainWindow] = BrowserWindow.getAllWindows();
      if (mainWindow === undefined) {
        throw new Error('应用没有打开的窗口');
      }
      const call = `globalThis.openatelierTest.dispatchTab(${JSON.stringify(id)}, 'write', ${JSON.stringify({ text: content })})`;
      await mainWindow.webContents.executeJavaScript(call);
      setTimeout(() => electronApp.quit(), 0);
    },
    [tabId, text] as const,
  );
}

/**
 * 把主进程关窗口前调的那个页面函数（apps/web/src/desktop-bridge.ts）换掉，精确控制页面什么时候回复，
 * 绕开防抖和 visibilitychange。返回换之前它在不在：约定的名字要是改了，这里换掉的是一个没人调的东西。
 */
function replacePrepareToClose(window: Page, replyAfterMs: number | 'never'): Promise<boolean> {
  return window.evaluate((delayMs) => {
    const hasBridge = typeof globalThis.openatelierPrepareToClose === 'function';
    globalThis.openatelierPrepareToClose = () =>
      delayMs === 'never'
        ? new Promise<void>(() => undefined)
        : new Promise<void>((resolve) => setTimeout(resolve, delayMs));
    return hasBridge;
  }, replyAfterMs);
}

/**
 * 在主进程里给关窗口计时：从调 close() 到窗口真的关掉（closed）。关掉最后一个窗口时 Electron 默认会退出应用，
 * 先挂一个 window-all-closed 的空监听把它留住，量完再由 desktop.quit 正常退出。
 */
function timeWindowClose(
  app: ElectronApplication,
): Promise<{ elapsedMs: number; openWindowCount: number }> {
  return app.evaluate(async ({ app: electronApp, BrowserWindow }) => {
    const [mainWindow] = BrowserWindow.getAllWindows();
    if (mainWindow === undefined) {
      throw new Error('应用没有打开的窗口');
    }
    electronApp.on('window-all-closed', () => undefined);
    const closed = new Promise<void>((resolve) => {
      mainWindow.once('closed', () => resolve());
    });
    const startedAt = Date.now();
    mainWindow.close();
    await closed;
    return {
      elapsedMs: Date.now() - startedAt,
      openWindowCount: BrowserWindow.getAllWindows().length,
    };
  });
}

test('openatelier:// 加载的页面是安全上下文、有 Web Locks；写好的便签关掉应用重开还在，数据在数据目录里', async () => {
  const text = '关掉之前已经写进存储的字';
  const first = await desktop.launchWithTestHook();
  const pageEnvironment = await first.window.evaluate(() => ({
    protocol: location.protocol,
    isSecure: isSecureContext,
    hasLocks: 'locks' in navigator,
  }));
  expect(pageEnvironment).toEqual({ protocol: 'openatelier:', isSecure: true, hasLocks: true });
  const tabId = await createNote(first.window);
  await first.window.evaluate(
    ([id, value]) => globalThis.openatelierTest?.dispatchTab(id, 'write', { text: value }),
    [tabId, text] as const,
  );
  // 等防抖之后的那次写真的落进存储，再正常关掉
  await expect
    .poll(() =>
      first.window.evaluate(async (id) => {
        const stored = await globalThis.openatelierTest?.storage.dump();
        // 页签内容记在画布分区的 tabStates 类下（需求 0281）
        return stored?.records.find(
          (record) =>
            record.partition === 'canvas' && record.collection === 'tabStates' && record.key === id,
        )?.value;
      }, tabId),
    )
    .toMatchObject({ state: { draft: text } });
  await desktop.quit(first.app);

  const indexedDbDirectory = await stat(join(desktop.home, DESKTOP_DATA_DIRECTORY, 'IndexedDB'));
  expect(indexedDbDirectory.isDirectory()).toBe(true);

  const second = await desktop.launchWithTestHook();
  await expect.poll(() => noteState(second.window, tabId)).toEqual({ draft: text, saved: '' });
  expect(await second.window.evaluate(() => globalThis.openatelierTest?.errors())).toEqual([]);
  await desktop.quit(second.app);
});

// 对照（2026-12-04 实测）：同样的步骤再把页面上的 openatelierPrepareToClose 去掉，重开后便签是空的，
// 所以这条过了，靠的就是主进程退出前的通知
test('写完字马上退出应用（还在防抖里）：主进程退出前通知页面写掉了，重开内容还在', async () => {
  const text = '刚写完就退出';
  const first = await desktop.launchWithTestHook();
  const tabId = await createNote(first.window);
  // 先把新建便签的布局写掉，这条用例只看页签内容
  await first.window.evaluate(() => globalThis.openatelierTest?.storage.flush());
  await blockHiddenFlush(first.window);
  await writeThenQuit(first.app, tabId, text);
  await desktop.quit(first.app);

  const second = await desktop.launchWithTestHook();
  await expect.poll(() => noteState(second.window, tabId)).toEqual({ draft: text, saved: '' });
  await desktop.quit(second.app);
});

test('关窗口时主进程等页面回复了才关：页面晚 800 毫秒回复，窗口在那之后、超时之前关掉', async () => {
  const { app, window } = await desktop.launch();
  expect(await replacePrepareToClose(window, SLOW_REPLY_MS)).toBe(true);
  const { elapsedMs, openWindowCount } = await timeWindowClose(app);
  expect(openWindowCount).toBe(0);
  expect(elapsedMs).toBeGreaterThanOrEqual(SLOW_REPLY_MS - TIMER_TOLERANCE_MS);
  // 比超时短：是收到回复就关的，不是每次都等满了才关
  expect(elapsedMs).toBeLessThan(FLUSH_TIMEOUT_MS);
  await desktop.quit(app);
});

test('关窗口时页面一直不回复：主进程最多等 FLUSH_TIMEOUT_MS，窗口照样关掉，应用不会卡死', async () => {
  const { app, window } = await desktop.launch();
  expect(await replacePrepareToClose(window, 'never')).toBe(true);
  const { elapsedMs, openWindowCount } = await timeWindowClose(app);
  expect(openWindowCount).toBe(0);
  expect(elapsedMs).toBeGreaterThanOrEqual(FLUSH_TIMEOUT_MS - TIMER_TOLERANCE_MS);
  expect(elapsedMs).toBeLessThanOrEqual(FLUSH_TIMEOUT_MS * BUSY_MACHINE_FACTOR);
  await desktop.quit(app);
});
