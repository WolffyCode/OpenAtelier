// 「通用」里「关于」的组件测试（需求 0111）
import { PLUGIN_API_LEVELS } from '@openatelier/sdk';
import '@openatelier/ui/theme.css';
import { createTestLocalHost } from '@openatelier/client-core/testing';
import { createMemoryConfig, createTestModel } from '@openatelier/testkit';
import { describe, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { createGeneralModel } from '../models/general.ts';
import { GeneralView } from './general-view.tsx';
import { mountView, viewProps } from './view-testing.tsx';

const RELEASE_VERSION = '1.2.0-release';
const LOCAL_VERSION = '0.5.0-beta+1a2b3c4d';
const PLUGIN_API = 3;

async function showAbout(version: string, options: { readonly hasHost: boolean }) {
  const services = {
    config: createMemoryConfig(),
    ...(options.hasHost ? { hosts: createTestLocalHost().hosts } : {}),
  };
  const model = await createTestModel(
    createGeneralModel({ version, api: PLUGIN_API }),
    {},
    services,
  );
  mountView(<GeneralView {...viewProps(model)} />);
}

describe('「关于」', () => {
  test('软件版本写三段号和通道小标，插件接口级别写第几级、本机 host 还认最老第几级', async () => {
    await showAbout(RELEASE_VERSION, { hasHost: true });
    await expect.element(page.getByText('1.2.0', { exact: true })).toBeVisible();
    await expect.element(page.getByText('release', { exact: true })).toBeVisible();
    // 本机 host 还认的最老一级取 sdk 现在的那一级
    const oldest = PLUGIN_API_LEVELS.page.minLevel;
    await expect
      .element(page.getByText(`第 ${PLUGIN_API} 级，还认第 ${oldest} 级起的插件`))
      .toBeVisible();
  });

  test('本机 host 没报插件接口：只写软件自己这一级', async () => {
    await showAbout(RELEASE_VERSION, { hasHost: false });
    await expect.element(page.getByText('第 3 级', { exact: true })).toBeVisible();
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
