import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { startHostProcess } from '@openatelier/testkit/node';
import { exerciseClipboardCopy, installClipboardProbe } from '../../e2e/clipboard-page.ts';
import { LINK_HOST_ENTRY } from '../../e2e/plugin-link/link-page.ts';
import { DesktopUnderTest } from '../desktop-app.ts';

const desktop = new DesktopUnderTest();
test.beforeEach(async () => {
  await desktop.setUp();
  await mkdir(join(desktop.home, 'config'), { recursive: true });
  await writeFile(join(desktop.home, 'config/general.json'), '{ "language": "zh-CN" }');
});
test.afterEach(() => desktop.tearDown());

test('Mac 隐藏窗口经同一剪贴板服务写入，主进程读回系统文字', async () => {
  const host = await startHostProcess({ entry: LINK_HOST_ENTRY });
  try {
    const { app, window } = await desktop.launchWithTestHook();
    await expect(window.locator('html')).toHaveAttribute('lang', 'zh-CN');
    expect(await window.evaluate(() => globalThis.isSecureContext)).toBe(true);
    await installClipboardProbe(window);
    await window.reload();
    await expect(window.locator('body')).toHaveAttribute('data-ready', 'true');
    const sentinel = `clipboard-before-copy-${randomUUID()}`;
    await app.evaluate(({ clipboard }, text) => clipboard.writeText(text), sentinel);
    expect(await app.evaluate(({ clipboard }) => clipboard.readText())).toBe(sentinel);
    await exerciseClipboardCopy(window, host);
    expect(await app.evaluate(({ clipboard }) => clipboard.readText())).toBe('0');
    await desktop.quit(app);
  } finally {
    await host.stop();
  }
});
