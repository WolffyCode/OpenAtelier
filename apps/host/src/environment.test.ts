import { describe, expect, test } from 'vitest';
import { readHostEnvironment, removeUnusedVariables } from './environment.ts';

function isSafeModeOf(value: string | undefined): boolean {
  return readHostEnvironment({ OPENATELIER_PORT: '0', OPENATELIER_SAFE_MODE: value }, 'user-home')
    .isSafeMode;
}

const UPDATE_CONTEXT = {
  indexPublicKey: 'cHVibGljLWtleQ==',
  certificateSha1: '00112233445566778899AABBCCDDEEFF00112233',
  baseUrl: 'https://github.com',
  appBundle: '/Applications/OpenAtelier Beta.app',
  appName: 'OpenAtelier Beta',
  bundleId: 'com.wolffycode.openatelier.beta',
};

function appUpdateOf(variables: Readonly<Record<string, string>>) {
  return readHostEnvironment({ OPENATELIER_PORT: '0', ...variables }, 'user-home').appUpdate;
}

describe('软件更新的上下文（需求 0225）', () => {
  test('主进程交来的上下文和代理照用，去哪查照上下文里写的', () => {
    expect(
      appUpdateOf({
        OPENATELIER_UPDATE_CONTEXT: JSON.stringify(UPDATE_CONTEXT),
        OPENATELIER_UPDATE_PROXY: 'http://127.0.0.1:7897',
      }),
    ).toEqual({ proxy: 'http://127.0.0.1:7897', context: UPDATE_CONTEXT });
  });

  test('host 不读测试变量：环境里有 OPENATELIER_UPDATE_BASE_URL 也照上下文去查；地址不是 http(s) 的上下文不认', () => {
    const settings = appUpdateOf({
      OPENATELIER_UPDATE_CONTEXT: JSON.stringify(UPDATE_CONTEXT),
      OPENATELIER_UPDATE_BASE_URL: 'http://127.0.0.1:4000',
    });
    expect(settings).toMatchObject({ context: { baseUrl: 'https://github.com' } });
    expect(
      appUpdateOf({
        OPENATELIER_UPDATE_CONTEXT: JSON.stringify({ ...UPDATE_CONTEXT, baseUrl: 'file:///tmp/x' }),
      }),
    ).toMatchObject({ disabledReason: expect.stringContaining('主进程交来的更新上下文不对') });
  });

  test('证书指纹缺了或不对，拼不出新包要满足的身份：不查也不装，原因写明', () => {
    const { certificateSha1: _dropped, ...withoutCertificate } = UPDATE_CONTEXT;
    for (const context of [withoutCertificate, { ...UPDATE_CONTEXT, certificateSha1: '' }]) {
      expect(appUpdateOf({ OPENATELIER_UPDATE_CONTEXT: JSON.stringify(context) })).toMatchObject({
        disabledReason: expect.stringContaining('主进程交来的更新上下文不对'),
      });
    }
    expect(
      appUpdateOf({
        OPENATELIER_UPDATE_CONTEXT: JSON.stringify({ ...UPDATE_CONTEXT, certificateSha1: 'AABB' }),
      }),
    ).toMatchObject({ disabledReason: expect.stringContaining('拼不出新包要满足的身份') });
  });

  test('上下文不是 JSON、少了字段：不查，原因写明', () => {
    for (const text of ['not json', JSON.stringify({ baseUrl: 'https://github.com' })]) {
      expect(appUpdateOf({ OPENATELIER_UPDATE_CONTEXT: text })).toMatchObject({
        disabledReason: expect.stringContaining('主进程交来的更新上下文不对'),
      });
    }
  });
});

describe('读环境变量', () => {
  test('没给 OPENATELIER_HOME 时数据目录是 ~/.openatelier', () => {
    const environment = readHostEnvironment({ OPENATELIER_PORT: '0' }, 'user-home');
    expect(environment).toEqual({
      home: 'user-home/.openatelier',
      port: 0,
      testCredentialFile: undefined,
      windowCredential: undefined,
      userHome: 'user-home',
      isSafeMode: false,
      appVersion: '0.0.0-alpha',
      appUpdate: { disabledReason: '开发版、本机打的包不查更新' },
    });
  });

  test('给了就用给的；空字符串当没给', () => {
    const environment = readHostEnvironment(
      {
        OPENATELIER_HOME: '/data',
        OPENATELIER_PORT: '4321',
        OPENATELIER_TEST_CREDENTIAL_FILE: '',
        OPENATELIER_WINDOW_CREDENTIAL: 'from-launcher',
        OPENATELIER_APP_VERSION: '0.3.1-beta',
        OPENATELIER_SEEDS_DIRECTORY: '/app/plugins',
      },
      'user-home',
    );
    expect(environment).toEqual({
      home: '/data',
      port: 4321,
      testCredentialFile: undefined,
      windowCredential: 'from-launcher',
      userHome: 'user-home',
      isSafeMode: false,
      appVersion: '0.3.1-beta',
      appUpdate: { disabledReason: '开发版、本机打的包不查更新' },
      seedsDirectory: '/app/plugins',
    });
  });

  test('OPENATELIER_SAFE_MODE 是 1 才是安全模式', () => {
    expect(['1', '0', '', undefined].map(isSafeModeOf)).toEqual([true, false, false, false]);
  });

  test('OPENATELIER_PORT 没给、不是整数、超出范围都报错，不悄悄用默认端口', () => {
    const accepted = [undefined, '', 'abc', '-1', '1.5', '65536'].filter((port) => {
      try {
        readHostEnvironment({ OPENATELIER_PORT: port }, 'user-home');
        return true;
      } catch (error) {
        return !(error instanceof Error && error.message.includes('OPENATELIER_PORT'));
      }
    });
    expect(accepted).toEqual([]);
    expect(readHostEnvironment({ OPENATELIER_PORT: '65535' }, 'user-home').port).toBe(65535);
  });
});

// ELECTRON_RUN_AS_NODE 留给引擎：它用 host 自己的程序起后台进程，删了那个进程就成了又一个 Electron 应用（需求 0182）
test('删掉这次不用的 OPENATELIER_*、读过的窗口凭据、安全模式和版本号；ELECTRON_RUN_AS_NODE 和别的变量不动', () => {
  const environment: Record<string, string | undefined> = {
    OPENATELIER_HOME: '/data',
    OPENATELIER_PORT: '0',
    OPENATELIER_TEST_CREDENTIAL_FILE: '/credential',
    OPENATELIER_WINDOW_CREDENTIAL: 'from-launcher',
    OPENATELIER_SAFE_MODE: '1',
    OPENATELIER_APP_VERSION: '0.3.1-beta',
    ELECTRON_RUN_AS_NODE: '1',
    OPENATELIER_E2E_PORT: '4173',
    OPENATELIER_HEADED: '1',
    PATH: '/bin',
  };
  removeUnusedVariables(environment);
  expect(environment).toEqual({
    OPENATELIER_HOME: '/data',
    OPENATELIER_PORT: '0',
    OPENATELIER_TEST_CREDENTIAL_FILE: '/credential',
    ELECTRON_RUN_AS_NODE: '1',
    PATH: '/bin',
  });
});
