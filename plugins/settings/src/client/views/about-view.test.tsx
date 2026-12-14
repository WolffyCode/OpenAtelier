// 「系统 › 关于」的组件测试（需求 0111、0288）：版本那几行原来在「通用」里，0288 挪过来；加上软件更新那一节
import { PLUGIN_API_LEVELS } from '@openatelier/sdk';
import '@openatelier/ui/theme.css';
import { createMemoryConfig, createRecordingOpen, createTestModel } from '@openatelier/testkit';
import { describe, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { createAboutModel, createInstallTracker } from '../models/about.ts';
import { connectedHosts, fakeAppUpdate, stubLinks } from '../models/testing.ts';
import { AboutView } from './about-view.tsx';
import { mountView, viewProps } from './view-testing.tsx';

const RELEASE_VERSION = '1.2.0-release';
const LOCAL_VERSION = '0.5.0-beta+1a2b3c4d';
const PLUGIN_API = 3;
// 本机 host 握手报的：页面这一侧还认的最老一级取 sdk 现在的那一级
const LOCAL_OVERVIEW = {
  version: RELEASE_VERSION,
  isSafeMode: false,
  dataDirectory: '~/.openatelier',
  name: 'MacBook Pro',
  pluginApi: { host: PLUGIN_API_LEVELS.host, page: PLUGIN_API_LEVELS.page },
};

async function showAbout(
  version: string,
  options: { readonly hasHost: boolean; readonly update?: ReturnType<typeof fakeAppUpdate> },
) {
  const opening = createRecordingOpen();
  const services = { config: createMemoryConfig(), open: opening.open };
  const hosts = options.hasHost ? connectedHosts(LOCAL_OVERVIEW) : stubLinks().hosts;
  const update = options.update ?? fakeAppUpdate();
  const model = await createTestModel(
    createAboutModel({
      app: { version, api: PLUGIN_API },
      appUpdate: update.api,
      hosts,
      install: createInstallTracker(),
    }),
    {},
    services,
  );
  mountView(<AboutView {...viewProps(model)} />);
  return { model, update, opening };
}

const RELEASE = {
  version: '1.2.1-release',
  size: 168_000_000,
  publishedAt: '2026-12-12T08:00:00Z',
  changes: [{ version: '1.2.1-release', title: 'fix: 新的那条', commit: 'aaaaaaaa' }],
  canvasFormat: 1,
};

describe('软件更新那一节（需求 0288）', () => {
  test('没连上本机后台：只写这一句', async () => {
    await showAbout(RELEASE_VERSION, { hasHost: false });
    await expect.element(page.getByText('还没连上本机后台，查不了更新')).toBeVisible();
  });

  test('有新版本：写哪一版和更新内容，「更新」发给门面，「检查更新」手动查一次', async () => {
    const update = fakeAppUpdate();
    update.show({ phase: 'available', current: RELEASE_VERSION, release: RELEASE });
    await showAbout(RELEASE_VERSION, { hasHost: false, update });
    await expect.element(page.getByText('fix: 新的那条')).toBeVisible();
    await page.getByRole('button', { name: '更新', exact: true }).click();
    expect(update.api.download).toHaveBeenCalledTimes(1);
    await page.getByRole('button', { name: '检查更新' }).click();
    expect(update.api.check).toHaveBeenCalledWith(true);
  });

  test('下好了点「重启并安装」：往下开确认那一层', async () => {
    const update = fakeAppUpdate();
    update.show({ phase: 'ready', current: RELEASE_VERSION, release: RELEASE });
    const { opening } = await showAbout(RELEASE_VERSION, { hasHost: false, update });
    await page.getByRole('button', { name: '重启并安装' }).click();
    await expect
      .poll(() => opening.requests)
      .toContainEqual(
        expect.objectContaining({ target: { kind: 'install', version: RELEASE.version } }),
      );
  });

  test('行下面的副句照设置稿画：下载中写在后台下，留着上一个版本写会自动回去（0288 一审 S3）', async () => {
    const update = fakeAppUpdate();
    update.show({
      phase: 'downloading',
      current: RELEASE_VERSION,
      release: RELEASE,
      progress: { received: 45, total: 100 },
      previous: { version: '1.1.0-release', canvasFormat: 1 },
    });
    await showAbout(RELEASE_VERSION, { hasHost: false, update });
    await expect.element(page.getByText('在后台下，关掉设置也照样下')).toBeVisible();
    await expect
      .element(page.getByText('上一个版本还留着；新版起不来时也会自动回到它'))
      .toBeVisible();
  });

  test('浏览器页面里：「重启并安装」灰着，写只能在 Mac 客户端里装', async () => {
    const update = fakeAppUpdate({ canInstall: false });
    update.show({ phase: 'ready', current: RELEASE_VERSION, release: RELEASE });
    await showAbout(RELEASE_VERSION, { hasHost: false, update });
    await expect.element(page.getByText('只能在 Mac 客户端里装')).toBeVisible();
    await expect.element(page.getByRole('button', { name: '重启并安装' })).toBeDisabled();
  });
});

describe('「关于」', () => {
  test('软件版本写三段号和通道小标；插件接口写主机、页面两级，各自认第几级起（需求 0300）', async () => {
    await showAbout(RELEASE_VERSION, { hasHost: true });
    await expect.element(page.getByText('1.2.0', { exact: true })).toBeVisible();
    await expect.element(page.getByText('release', { exact: true })).toBeVisible();
    // 本机 host 报的两侧级别取 sdk 现在的
    const { host, page: pageApi } = PLUGIN_API_LEVELS;
    const levels = `主机第 ${host.level} 级（认第 ${host.minLevel} 级起）· 页面第 ${PLUGIN_API} 级（认第 ${pageApi.minLevel} 级起）`;
    await expect.element(page.getByText(levels)).toBeVisible();
  });

  test('本机 host 没报插件接口：只写页面这一侧现在这一级', async () => {
    await showAbout(RELEASE_VERSION, { hasHost: false });
    await expect.element(page.getByText(`页面第 ${PLUGIN_API} 级`, { exact: true })).toBeVisible();
  });

  test('构建：只有带提交号的版本才有这一行', async () => {
    await showAbout(RELEASE_VERSION, { hasHost: false });
    await expect.element(page.getByText('许可证')).toBeVisible();
    expect(page.getByText('构建', { exact: true }).elements()).toHaveLength(0);
  });

  test('本机开发构建：写出提交号', async () => {
    await showAbout(LOCAL_VERSION, { hasHost: false });
    await expect.element(page.getByText('构建', { exact: true })).toBeVisible();
    await expect.element(page.getByText('1a2b3c4d', { exact: true })).toBeVisible();
    await expect.element(page.getByText('beta', { exact: true })).toBeVisible();
  });
});
