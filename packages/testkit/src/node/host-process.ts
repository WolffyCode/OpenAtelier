import { spawn, type ChildProcessByStdio } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import type { Readable, Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import type { IsolatedEnvironment } from './isolated-environment.ts';

/** 起 host 进程的选项，都可以不给。 */
export interface HostProcessOptions {
  /** 要跑的入口文件。默认是 `apps/host/src/main.ts`；要多装一个测试插件时，照它的写法另写一个入口传进来。 */
  readonly entry?: URL;
  /** 数据目录。不给就用临时目录里的，停止时删掉；给了就用它、不删（测重启后 `hostId` 不变这类）。 */
  readonly home?: string;
  /** 子进程的 `HOME`。不给就用临时目录里的，停止时删掉；给了就用它、不删。 */
  readonly userHome?: string;
  /** 端口，默认 0（随机）。 */
  readonly port?: number;
  /**
   * 再加的环境变量，比如假模型接口的地址。不能有 {@link HOST_MANAGED_VARIABLES} 里的：它们由上面几项定，
   * 盖掉了返回值里的数据目录、主目录就跟子进程实际用的对不上。
   */
  readonly env?: Readonly<Record<string, string>>;
}

/** host 进程怎么退出的。 */
export interface HostExit {
  readonly code: number | null;
  readonly signal: NodeJS.Signals | null;
}

/** 跑起来的 host 进程。 */
export interface HostProcess {
  /** 连它的地址：`ws://127.0.0.1:<端口>/ws`。 */
  readonly url: string;
  readonly port: number;
  readonly hostId: string;
  /** 它签给测试的窗口凭据，`hello` 带上它。 */
  readonly credential: string;
  /** 它的数据目录。 */
  readonly home: string;
  /** 它的 `HOME`：选项给的那个，不给就是临时目录；测试在里面摆用户的文件（个人收藏、目录建议从这里开始）。 */
  readonly userHome: string;
  /** 它的日志文件。 */
  readonly logFile: string;
  /** 子进程本身：测信号、标准输入关闭时用。 */
  readonly child: ChildProcessByStdio<Writable, Readable, Readable>;
  /** 进程退出时兑现。 */
  readonly exited: Promise<HostExit>;
  /** 到现在为止的标准输出和标准错误。 */
  output(): { readonly stdout: string; readonly stderr: string };
  /** 发 SIGTERM、等它退出，删掉临时目录；已经退出了就只清理。 */
  stop(): Promise<HostExit>;
}

/** host 进程没打 `READY` 就退出了：带着退出码和它的输出（第二个 host 打的 `RUNNING` 行在 `stdout` 里）。 */
export class HostStartError extends Error {
  readonly exit: HostExit;
  readonly stdout: string;
  readonly stderr: string;

  constructor(exit: HostExit, output: { readonly stdout: string; readonly stderr: string }) {
    super(
      `host 进程没打 READY 就退出了（退出码 ${exit.code}，信号 ${exit.signal}）\n` +
        `标准输出：${output.stdout}\n标准错误：${output.stderr}`,
    );
    this.name = 'HostStartError';
    this.exit = exit;
    this.stdout = output.stdout;
    this.stderr = output.stderr;
  }
}

// testkit 不能依赖 apps/host（依赖方向），按仓库里的位置找入口：这个文件在 packages/testkit/src/node/ 下
const DEFAULT_ENTRY = new URL('../../../../apps/host/src/main.ts', import.meta.url);
const READY_PREFIX = 'READY ';
// 子进程只带这些环境变量：测试机上的 OPENATELIER_*、引擎和各家 CLI 的变量一个都进不去
const INHERITED_VARIABLES = ['PATH', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TZ', 'TMPDIR'];
const USER_HOME_VARIABLE = 'HOME';
const DATA_HOME_VARIABLE = 'OPENATELIER_HOME';
const PORT_VARIABLE = 'OPENATELIER_PORT';
const CREDENTIAL_FILE_VARIABLE = 'OPENATELIER_TEST_CREDENTIAL_FILE';
/** 由 {@link startHostProcess} 自己按选项定的环境变量，选项 `env` 里不能有。 */
const HOST_MANAGED_VARIABLES: readonly string[] = [
  USER_HOME_VARIABLE,
  DATA_HOME_VARIABLE,
  PORT_VARIABLE,
  CREDENTIAL_FILE_VARIABLE,
];

interface ReadyLine {
  readonly hostId: string;
  readonly port: number;
}

function parseReadyLine(line: string): ReadyLine | undefined {
  if (!line.startsWith(READY_PREFIX)) {
    return undefined;
  }
  const value: unknown = JSON.parse(line.slice(READY_PREFIX.length));
  if (typeof value !== 'object' || value === null) {
    throw new Error(`READY 行的格式不对：${line}`);
  }
  const hostId: unknown = Reflect.get(value, 'hostId');
  const port: unknown = Reflect.get(value, 'port');
  if (typeof hostId !== 'string' || typeof port !== 'number') {
    throw new Error(`READY 行的格式不对：${line}`);
  }
  return { hostId, port };
}

function childEnvironment(paths: {
  readonly home: string;
  readonly userHome: string;
  readonly credentialFile: string;
  readonly options: HostProcessOptions;
}): Record<string, string> {
  const inherited = INHERITED_VARIABLES.flatMap((name) => {
    const value = process.env[name];
    return value === undefined ? [] : [[name, value] as const];
  });
  return {
    ...Object.fromEntries(inherited),
    [USER_HOME_VARIABLE]: paths.userHome,
    [DATA_HOME_VARIABLE]: paths.home,
    [PORT_VARIABLE]: String(paths.options.port ?? 0),
    [CREDENTIAL_FILE_VARIABLE]: paths.credentialFile,
    ...paths.options.env,
  };
}

/** @throws {Error} `env` 里有 startHostProcess 自己管的环境变量时，写明是哪几个 */
function assertNoManagedVariables(env: Readonly<Record<string, string>>): void {
  const managed = HOST_MANAGED_VARIABLES.filter((name) => Object.hasOwn(env, name));
  if (managed.length > 0) {
    throw new Error(
      `startHostProcess 的 env 里不能有它自己管的环境变量：${managed.join('、')}；` +
        '数据目录用 home、主目录用 userHome、端口用 port 给',
    );
  }
}

function waitForReady(
  child: ChildProcessByStdio<Writable, Readable, Readable>,
  exited: Promise<HostExit>,
  output: () => { readonly stdout: string; readonly stderr: string },
): Promise<ReadyLine> {
  return new Promise((resolve, reject) => {
    const lines = createInterface({ input: child.stdout });
    lines.on('line', (line) => {
      try {
        const ready = parseReadyLine(line);
        if (ready !== undefined) {
          resolve(ready);
        }
      } catch (error) {
        reject(error);
      }
    });
    exited.then((exit) => reject(new HostStartError(exit, output())), reject);
  });
}

/**
 * 起一个真实的 host 进程：临时数据目录、端口 0、测试凭据，等它在标准输出打 `READY` 后返回地址和凭据。
 * 子进程的 `HOME` 也指到临时目录（或者选项给的），碰不到真实的用户目录。
 * @throws {Error} 选项 `env` 里有它自己管的环境变量时，不起进程
 * @throws {HostStartError} 进程没打 `READY` 就退出时
 */
export async function startHostProcess(options: HostProcessOptions = {}): Promise<HostProcess> {
  assertNoManagedVariables(options.env ?? {});
  const root = await mkdtemp(join(tmpdir(), 'openatelier-host-'));
  const home = options.home ?? join(root, 'data');
  const userHome = options.userHome ?? join(root, 'home');
  const credentialFile = join(root, 'credential');
  if (options.userHome === undefined) {
    await mkdir(userHome);
  }
  const child = spawn(process.execPath, [fileURLToPath(options.entry ?? DEFAULT_ENTRY)], {
    env: childEnvironment({ home, userHome, credentialFile, options }),
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk: Buffer) => {
    stdout += chunk.toString('utf8');
  });
  child.stderr.on('data', (chunk: Buffer) => {
    stderr += chunk.toString('utf8');
  });
  const output = (): { stdout: string; stderr: string } => ({ stdout, stderr });
  const exited = new Promise<HostExit>((resolve) => {
    child.once('exit', (code, signal) => resolve({ code, signal }));
  });
  const cleanUp = (): Promise<void> => rm(root, { recursive: true, force: true });
  let ready: ReadyLine;
  try {
    ready = await waitForReady(child, exited, output);
  } catch (error) {
    child.kill('SIGKILL');
    await exited;
    await cleanUp();
    throw error;
  }
  return {
    url: `ws://127.0.0.1:${ready.port}/ws`,
    port: ready.port,
    hostId: ready.hostId,
    credential: await readFile(credentialFile, 'utf8'),
    home,
    userHome,
    logFile: join(home, 'logs', 'host.log'),
    child,
    exited,
    output,
    async stop() {
      if (child.exitCode === null && child.signalCode === null) {
        child.kill('SIGTERM');
      }
      const exit = await exited;
      await cleanUp();
      return exit;
    },
  };
}

/**
 * 在一套隔离环境里起正式入口的 host（装着内部引擎）：数据目录是这套环境的 `openatelierHome`，`HOME` 是它的 `home`，
 * 其余环境变量是它的基础环境（两家 CLI 的配置目录、假模型接口）。几样必须取自同一套环境，所以不让调用方分开给。
 * 子进程的环境变量是继承白名单里的几项加上这份基础环境；基础环境由 `createIsolatedEnvironment` 从零拼出来，不是测试进程的全部环境变量。
 * @throws {Error} 基础环境里带着 `OPENATELIER_HOME` 这类由 host 进程自己定的变量时（建环境时经 `inherited` 塞进去的），不起进程
 * @throws {HostStartError} 进程没打 `READY` 就退出时
 */
export function startHostIn(environment: IsolatedEnvironment): Promise<HostProcess> {
  // 基础环境的 HOME 就是这套环境的 home，改由 userHome 交出去
  const env = Object.fromEntries(
    Object.entries(environment.baseEnvironment).filter(([name]) => name !== USER_HOME_VARIABLE),
  );
  return startHostProcess({
    home: environment.openatelierHome,
    userHome: environment.home,
    env,
  });
}
