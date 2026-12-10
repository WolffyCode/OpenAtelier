import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { parseShellEnvironment, readShellEnvironment } from './shell-environment.ts';

const START = '__OPENATELIER_SHELL_ENV_START__';
const END = '__OPENATELIER_SHELL_ENV_END__';
const PROBE_TIMEOUT_MS = 10_000;
const SHORT_TIMEOUT_MS = 300;

const homes: string[] = [];

afterAll(() => {
  for (const home of homes) {
    rmSync(home, { recursive: true, force: true });
  }
});

/** 一个只有 .zshrc 的临时主目录：.zshrc 设一个变量、往 PATH 前面加一段、再随手打点别的字。 */
function homeWithZshrc(): string {
  const home = mkdtempSync(join(tmpdir(), 'openatelier-shell-env-'));
  homes.push(home);
  writeFileSync(
    join(home, '.zshrc'),
    [
      'export OA_TEST_FROM_RC=yes',
      'export PATH="/opt/oa-test/bin:$PATH"',
      'echo 欢迎回来',
      '',
    ].join('\n'),
  );
  return home;
}

describe('从输出里取环境', () => {
  test('只认两个记号之间的 JSON，前后别的字不管；我们自己的变量和 ELECTRON_RUN_AS_NODE 不要', () => {
    const variables = {
      PATH: '/usr/bin',
      OPENATELIER_HOME: '/x',
      ELECTRON_RUN_AS_NODE: '1',
      A: 'b',
    };
    const output = `欢迎回来\n${START}${JSON.stringify(variables)}${END}\n再见`;
    expect(parseShellEnvironment(output)).toEqual({ PATH: '/usr/bin', A: 'b' });
  });

  test.each([
    ['没有记号', 'PATH=/usr/bin'],
    ['只有开头记号', `${START}{}`],
    ['记号之间不是 JSON', `${START}not json${END}`],
    ['记号之间不是对象', `${START}42${END}`],
  ])('%s：当没拿到', (_name, output) => {
    expect(parseShellEnvironment(output)).toBeUndefined();
  });
});

describe('跑一次登录 shell', () => {
  test('以「交互 + 登录」方式跑：.zshrc 里设的变量和 PATH 都拿得到', async () => {
    const home = homeWithZshrc();
    const result = await readShellEnvironment({
      shell: '/bin/zsh',
      executable: process.execPath,
      timeoutMs: PROBE_TIMEOUT_MS,
      environment: { HOME: home, PATH: '/usr/bin:/bin', OPENATELIER_HOME: '/from-app' },
    });
    expect(result.kind).toBe('read');
    const variables = result.kind === 'read' ? result.variables : {};
    expect(variables.OA_TEST_FROM_RC).toBe('yes');
    expect(variables.PATH?.startsWith('/opt/oa-test/bin:')).toBe(true);
    expect(variables.OPENATELIER_HOME).toBeUndefined();
    expect(variables.ELECTRON_RUN_AS_NODE).toBeUndefined();
  });

  test('超时就放弃，给出原因', async () => {
    const home = mkdtempSync(join(tmpdir(), 'openatelier-shell-env-'));
    homes.push(home);
    writeFileSync(join(home, '.zshrc'), 'sleep 5\n');
    const result = await readShellEnvironment({
      shell: '/bin/zsh',
      executable: process.execPath,
      timeoutMs: SHORT_TIMEOUT_MS,
      environment: { HOME: home, PATH: '/usr/bin:/bin' },
    });
    expect(result).toEqual({ kind: 'failed', reason: '300 毫秒还没跑完' });
  });

  test('shell 起不来也只给出原因，不抛错', async () => {
    const result = await readShellEnvironment({
      shell: '/no/such/shell',
      executable: process.execPath,
      timeoutMs: PROBE_TIMEOUT_MS,
      environment: {},
    });
    expect(result.kind).toBe('failed');
  });
});
