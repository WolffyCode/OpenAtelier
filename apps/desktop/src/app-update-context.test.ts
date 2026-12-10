import type { AppBuildInfo } from '@openatelier/web/desktop-bridge';
import { describe, expect, test } from 'vitest';
import { appUpdateContextOf, proxyUrlOf } from './app-update-context.ts';

const RELEASE_KEYS = {
  certificateSha1: '00112233445566778899AABBCCDDEEFF00112233',
  indexPublicKey: 'cHVibGljLWtleQ==',
};

const BETA_INFO: AppBuildInfo = {
  format: 2,
  version: '0.1.0-beta',
  channel: 'beta',
  commit: '1a2b3c4d',
  builtAt: '2026-12-10T00:00:00.000Z',
  identity: {
    appName: 'OpenAtelier Beta',
    bundleId: 'com.wolffycode.openatelier.beta',
    hostHomeName: '.openatelier-beta',
  },
  pluginApi: { level: 1, minLevel: 1 },
  dataFormats: { canvas: 3 },
  hasTestHooks: false,
  releaseKeys: RELEASE_KEYS,
};

const APP_BUNDLE = 'Applications/OpenAtelier Beta.app';
const BASE_URL = 'https://github.com';

describe('交给 host 的更新上下文（需求 0225）', () => {
  test('钥匙、身份都取自这个包的 app.json，带上「上一个版本」', () => {
    const previous = { version: '0.0.9-beta', canvasFormat: 3 };
    expect(
      appUpdateContextOf({
        appInfo: BETA_INFO,
        appBundle: APP_BUNDLE,
        previous,
        baseUrl: BASE_URL,
      }),
    ).toEqual({
      indexPublicKey: RELEASE_KEYS.indexPublicKey,
      certificateSha1: RELEASE_KEYS.certificateSha1,
      baseUrl: BASE_URL,
      appBundle: APP_BUNDLE,
      appName: 'OpenAtelier Beta',
      bundleId: 'com.wolffycode.openatelier.beta',
      previous,
    });
  });

  test('app.json 没有发版钥匙（ad-hoc 签的包）：不给上下文，host 不查', () => {
    const appInfo = { ...BETA_INFO, releaseKeys: null };
    expect(
      appUpdateContextOf({
        appInfo,
        appBundle: APP_BUNDLE,
        previous: undefined,
        baseUrl: BASE_URL,
      }),
    ).toBe(undefined);
  });
});

describe('系统代理换成 host 认的地址', () => {
  test.each([
    ['PROXY 127.0.0.1:7897; DIRECT', 'http://127.0.0.1:7897'],
    ['HTTPS proxy.example:443', 'https://proxy.example:443'],
    ['DIRECT', undefined],
    ['SOCKS5 127.0.0.1:7898', undefined],
    ['', undefined],
  ])('%s', (rule, expected) => {
    expect(proxyUrlOf(rule)).toBe(expected);
  });
});
