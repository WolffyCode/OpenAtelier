import { describe, expect, test } from 'vitest';
import { readHostEnvironment, removeUnusedVariables } from './environment.ts';

function isSafeModeOf(value: string | undefined): boolean {
  return readHostEnvironment({ OPENATELIER_PORT: '0', OPENATELIER_SAFE_MODE: value }, 'user-home')
    .isSafeMode;
}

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
