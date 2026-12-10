import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterAll, describe, expect, test } from 'vitest';
import { loginShellOf, parseShellEnvironment, readShellEnvironment } from './shell-environment.ts';

const START = '__OPENATELIER_SHELL_ENV_START__';
const END = '__OPENATELIER_SHELL_ENV_END__';
const PROBE_TIMEOUT_MS = 10_000;
const SHORT_TIMEOUT_MS = 300;
const POLL_MS = 50;
/** 卡住的 .zshrc 里起的子进程睡这么久：比测试长得多，没被停掉就一直在。 */
const STUCK_SECONDS = 30;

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

/** .zshrc 起一个卡住的子进程（像卡住的 nvm），把它的进程号写下来。 */
function homeWithStuckChild(): string {
  const home = mkdtempSync(join(tmpdir(), 'openatelier-shell-env-'));
  homes.push(home);
  writeFileSync(
    join(home, '.zshrc'),
    `sh -c 'echo $$ > "$HOME/child.pid"; exec sleep ${String(STUCK_SECONDS)}'\n`,
  );
  return home;
}

async function stuckChildPid(home: string): Promise<number> {
  const pidFile = join(home, 'child.pid');
  while (!existsSync(pidFile) || readFileSync(pidFile, 'utf8').trim() === '') {
    await sleep(POLL_MS);
  }
  return Number(readFileSync(pidFile, 'utf8').trim());
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    // ESRCH：进程已经没了
    return false;
  }
}

describe('用哪个 shell', () => {
  test('用 $SHELL；没有或者是空串就用 /bin/zsh', () => {
    expect(loginShellOf({ SHELL: '/bin/bash' })).toBe('/bin/bash');
    expect(loginShellOf({ SHELL: '' })).toBe('/bin/zsh');
    expect(loginShellOf({})).toBe('/bin/zsh');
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

  test('超时时连 .zshrc 起的子进程一起停掉', async () => {
    const home = homeWithStuckChild();
    const reading = readShellEnvironment({
      shell: '/bin/zsh',
      executable: process.execPath,
      timeoutMs: SHORT_TIMEOUT_MS,
      environment: { HOME: home, PATH: '/usr/bin:/bin' },
    });
    const childPid = await stuckChildPid(home);
    expect(await reading).toEqual({ kind: 'failed', reason: '300 毫秒还没跑完' });
    await expect.poll(() => isAlive(childPid)).toBe(false);
  });

  test('应用要退出时取消：马上不等了，子进程一起停掉', async () => {
    const home = homeWithStuckChild();
    const quitting = new AbortController();
    const reading = readShellEnvironment({
      shell: '/bin/zsh',
      executable: process.execPath,
      timeoutMs: PROBE_TIMEOUT_MS,
      environment: { HOME: home, PATH: '/usr/bin:/bin' },
      signal: quitting.signal,
    });
    const childPid = await stuckChildPid(home);
    quitting.abort();
    expect(await reading).toEqual({ kind: 'failed', reason: '应用在退出，不等了' });
    await expect.poll(() => isAlive(childPid)).toBe(false);
  });

  test('已经取消了就不跑', async () => {
    const quitting = new AbortController();
    quitting.abort();
    const result = await readShellEnvironment({
      shell: '/bin/zsh',
      executable: process.execPath,
      timeoutMs: PROBE_TIMEOUT_MS,
      environment: {},
      signal: quitting.signal,
    });
    expect(result).toEqual({ kind: 'failed', reason: '应用在退出，不等了' });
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
