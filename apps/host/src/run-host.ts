import { homedir } from 'node:os';
import { createHost, type Host, type RepoPluginSource } from '@openatelier/host-core';
import type { TestServices } from '@openatelier/host-core/test-services';
import { HOST_STOP_TIMEOUT_MS } from '@openatelier/sdk';
import { readHostEnvironment, removeUnusedVariables, type HostEnvironment } from './environment.ts';
import { acquireHostLock, type HostLock } from './host-lock.ts';
import { formatLaunchLine } from './launch-lines.ts';
import { listenShellSocket, type ShellSocket } from './shell-socket.ts';

const EXIT_SUCCESS = 0;
const EXIT_FAILURE = 1;

function describe(error: unknown): string {
  if (error instanceof Error && error.cause !== undefined) {
    return `${error.message}：${describe(error.cause)}`;
  }
  return error instanceof Error ? error.message : String(error);
}

/** 起好的 host 和跟它一起要收拾的东西。 */
interface RunningProcess {
  readonly host: Host;
  readonly shellSocket: ShellSocket;
  readonly lock: HostLock;
}

/** 这次要起的 host：环境、软件版本、开发入口交来的仓库插件、测试入口交来的服务。 */
interface HostLaunch {
  readonly environment: HostEnvironment;
  readonly appVersion: string;
  readonly repoPlugins: RepoPluginSource | undefined;
  readonly testServices: readonly TestServices[];
  readonly moveToTrash: (path: string) => Promise<void>;
}

// 建 host、起插件、监听端口和 host.sock、把地址写回锁里；中途失败就把已经起来的停掉、放掉锁
async function bringUp(
  launch: HostLaunch,
  lock: HostLock,
): Promise<RunningProcess & { readonly port: number }> {
  const { environment } = launch;
  let host: Host | undefined;
  let shellSocket: ShellSocket | undefined;
  try {
    host = await createHost({
      home: environment.home,
      appVersion: launch.appVersion,
      ...(launch.repoPlugins === undefined ? {} : { repoPlugins: launch.repoPlugins }),
      testServices: launch.testServices,
      moveToTrash: launch.moveToTrash,
      isSafeMode: environment.isSafeMode,
      testCredentialFile: environment.testCredentialFile,
      windowCredential: environment.windowCredential,
      userHome: environment.userHome,
      appUpdate: environment.appUpdate,
      ...(environment.seedsDirectory === undefined
        ? {}
        : { seedsDirectory: environment.seedsDirectory }),
    });
    await host.startPlugins();
    const port = await host.listen(environment.port);
    const started = host;
    shellSocket = await listenShellSocket(
      environment.home,
      {
        allowWindowCredential: (credential) => started.allowWindowCredential(credential),
        appUpdate: started.appUpdate,
        pluginSwaps: started.pluginSwaps,
        noteUiSuspect: (windowId, reason) => started.noteUiSuspect(windowId, reason),
      },
      { logger: host.logger },
    );
    await lock.update({ port, hostId: host.hostId, shellSocket: shellSocket.path });
    return { host, shellSocket, lock, port };
  } catch (error) {
    host?.logger.error(`启动失败：${describe(error)}`);
    await shellSocket?.close();
    await host?.stop();
    await lock.release();
    throw error;
  }
}

async function shutDown(running: RunningProcess): Promise<void> {
  await running.shellSocket.close();
  await running.host.stop();
  await running.lock.release();
}

// 父进程用一根管子接着 host 的标准输入，管子断了就是父进程没了
function stopWhenAsked(running: RunningProcess): void {
  const { host } = running;
  let isStopping = false;
  const stop = (why: string): void => {
    if (isStopping) {
      return;
    }
    isStopping = true;
    host.logger.info(`${why}，开始停`);
    const forceExit = setTimeout(() => {
      host.logger.error(`${HOST_STOP_TIMEOUT_MS} 毫秒还没停完，直接退出`);
      running.shellSocket.discardFileNow();
      process.exit(EXIT_FAILURE);
    }, HOST_STOP_TIMEOUT_MS);
    shutDown(running).then(
      () => {
        clearTimeout(forceExit);
        process.exit(EXIT_SUCCESS);
      },
      (error: unknown) => {
        process.stderr.write(`host 停的时候出错：${describe(error)}\n`);
        process.exit(EXIT_FAILURE);
      },
    );
  };
  process.once('SIGTERM', () => stop('收到 SIGTERM'));
  process.stdin.once('end', () => stop('标准输入关了'));
  process.stdin.once('error', () => stop('标准输入出错'));
  process.stdin.resume();
}

/**
 * 入口交给 host 的几样，都可以不给（打包入口什么都不交）。装着的插件由 host-core 从插件仓读，不经入口。
 */
export interface HostEntry {
  /** 仓库插件（设计第 12 节）：只有开发入口 `main.ts` 交，所以正式包、测试包里没有这条路。 */
  readonly repoPluginsOf?: (home: string) => Promise<RepoPluginSource>;
  /** 测试入口直接挂在 host 上的服务（见 host-core 的 `HostOptions.testServices`）。 */
  readonly testServices?: readonly TestServices[];
  /**
   * 移进废纸篓用哪个（见 host-core 的 `HostOptions.moveToTrash`）：正式入口、开发入口交这台电脑的废纸篓，测试入口交数据目录
   * 旁边的临时目录。必填：忘了交就编译不过。
   */
  readonly trashOf: (home: string) => (path: string) => Promise<void>;
}

async function startHostProcess(entry: HostEntry): Promise<void> {
  const environment = readHostEnvironment(process.env, homedir());
  removeUnusedVariables(process.env);
  const { appVersion } = environment;
  const attempt = await acquireHostLock(environment.home, appVersion, environment.isSafeMode);
  if (attempt.kind === 'held') {
    // 照内部引擎：数据目录上已经有 host 在跑，告诉调用方去连它，自己退出；带上版本和模式，调用方据此接回或者请它退出
    const { pid, version, isSafeMode, port, hostId } = attempt.owner;
    process.stdout.write(
      formatLaunchLine({ kind: 'running', pid, version, isSafeMode, port, hostId }),
    );
    return;
  }
  const repoPlugins = await entry.repoPluginsOf?.(environment.home);
  const launch = {
    environment,
    appVersion,
    repoPlugins,
    testServices: entry.testServices ?? [],
    moveToTrash: entry.trashOf(environment.home),
  };
  const running = await bringUp(launch, attempt.lock);
  const { host, port } = running;
  stopWhenAsked(running);
  host.logger.info(`在 127.0.0.1:${port} 上起好了`);
  process.stdout.write(formatLaunchLine({ kind: 'ready', hostId: host.hostId, port }));
}

/**
 * 在当前进程里跑一个 host：读环境变量、抢锁、建 host-core、起插件仓里装着的插件（开发入口另交仓库插件）、监听，在标准输出打一行
 * `READY {"hostId":…,"port":…}`；收到 SIGTERM 或者标准输入关闭时先停插件、再关监听、放掉锁，10 秒没停完直接退出。
 * 数据目录上已经有 host 在跑时打一行 `RUNNING {"pid":…,"version":…,"port":…,"hostId":…}` 后退出。
 * 监听好以后开 `host.sock`（路径见 `shellSocketPathOf`，也写进锁里给排查的人看），拉起方经它给接回的 host 登记窗口凭据。
 * 启动失败时在标准错误打一行原因，退出码 1。
 */
export async function runHostProcess(entry: HostEntry): Promise<void> {
  try {
    await startHostProcess(entry);
  } catch (error) {
    process.stderr.write(`host 启动失败：${describe(error)}\n`);
    process.exit(EXIT_FAILURE);
  }
}
