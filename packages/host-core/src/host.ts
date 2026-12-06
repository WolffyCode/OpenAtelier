import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { HostId } from '@openatelier/protocol';
import { Context, type Component, type Fiber } from 'cordis';
import { provideConfigService } from './config/config-service.ts';
import { HostConfigService } from './config/host-config.ts';
import { HostServer } from './connection/host-server.ts';
import { provideFsService } from './fs/fs-service.ts';
import {
  issueWindowCredential,
  loadHostId,
  newHostEpoch,
  type WindowCredentials,
} from './identity.ts';
import { exportLogsToFile, type LogFile } from './log-file.ts';
import { provideHostService } from './remote/host-service.ts';
import { RemoteHub } from './remote/remote-hub.ts';
import { SYSTEM_TIMERS, type HostTimers } from './timers.ts';

/** 建 host 要的东西。 */
export interface HostOptions {
  /** 数据目录（`OPENATELIER_HOME`）：`hostId`、配置、日志都在这里。没有就按 0700 建。 */
  readonly home: string;
  /** 用户的主目录：文件服务的个人收藏、目录建议从这里开始。由入口读环境给出，测试给临时目录。 */
  readonly userHome: string;
  /** host 自己的版本，`welcome` 里给客户端。 */
  readonly hostVersion: string;
  /** 给了就签一份窗口凭据写进这个文件（0600）。只给测试和开发用。 */
  readonly testCredentialFile?: string | undefined;
  /** 拉起 host 的一方（Mac 客户端的主进程、开发脚本）给的窗口凭据。跟测试凭据一份都没有时谁都连不上。 */
  readonly windowCredential?: string | undefined;
  /** 握手超时、心跳用的计时器；测试注入一个手动推进的。默认用 Node 的。 */
  readonly timers?: HostTimers;
}

/**
 * 插件的后台半：一个 cordis 插件，声明 `inject: ['remote']`，在 `apply` 里经 `ctx.remote.provide` 提供服务。
 * 插件停掉时它提供的服务随之撤掉。
 */
export type HostPlugin = Component.Object;

/** 往 host 的日志文件里写一行；`stop` 之后写不进去。 */
export interface HostLogger {
  info(message: string): void;
  warn(message: string): void;
  error(message: string): void;
}

/** 建好的 host。按 `install` → `listen` 的顺序用，最后 `stop`。 */
export interface Host {
  readonly hostId: HostId;
  /** 这次启动的编号。 */
  readonly hostEpoch: string;
  /** 日志文件的路径。 */
  readonly logFile: string;
  /** 入口自己要记的事（收到停止信号、停不下来）也写进同一个日志文件。 */
  readonly logger: HostLogger;
  /**
   * 装插件的后台半，等它们都起好。
   * @throws 某个插件的 `apply` 抛错时
   */
  install(plugins: readonly HostPlugin[]): Promise<void>;
  /**
   * 开始监听本机回环 `ws://127.0.0.1:<端口>/ws`；`port` 为 0 时用随机端口。
   * @returns 实际监听的端口
   * @throws 端口被占时：不换端口
   */
  listen(port: number): Promise<number>;
  /**
   * 再认一份窗口凭据：接回已经在跑的 host 时，拉起方经 `host.sock` 登记它这次会话的凭据。
   * @throws 凭据太短时
   */
  allowWindowCredential(credential: string): void;
  /** 先停插件（它们提供的服务和订阅随之撤掉），再关掉所有连接和监听，等配置写完，最后关日志。 */
  stop(): Promise<void>;
}

const PRIVATE_DIRECTORY_MODE = 0o700;
const LOGS_DIRECTORY_NAME = 'logs';

class RunningHost implements Host {
  readonly hostId: HostId;
  readonly hostEpoch: string;
  readonly logFile: string;
  readonly logger: HostLogger;
  private readonly root: Context;
  private readonly server: HostServer;
  private readonly config: HostConfigService;
  private readonly credentials: WindowCredentials;
  private readonly logs: LogFile;
  private readonly fibers: Fiber[] = [];

  constructor(parts: {
    readonly root: Context;
    readonly server: HostServer;
    readonly config: HostConfigService;
    readonly credentials: WindowCredentials;
    readonly logs: LogFile;
    readonly identity: { readonly hostId: HostId; readonly hostEpoch: string };
  }) {
    this.root = parts.root;
    this.server = parts.server;
    this.config = parts.config;
    this.credentials = parts.credentials;
    this.logs = parts.logs;
    this.logFile = parts.logs.path;
    this.hostId = parts.identity.hostId;
    this.hostEpoch = parts.identity.hostEpoch;
    // 消息原样写，不当格式串解释
    const logger = parts.root.logger('host');
    this.logger = {
      info: (message) => logger.info('%s', message),
      warn: (message) => logger.warn('%s', message),
      error: (message) => logger.error('%s', message),
    };
  }

  async install(plugins: readonly HostPlugin[]): Promise<void> {
    for (const plugin of plugins) {
      const fiber = this.root.plugin(plugin);
      this.fibers.push(fiber);
      await fiber;
    }
  }

  listen(port: number): Promise<number> {
    return this.server.listen(port);
  }

  allowWindowCredential(credential: string): void {
    this.credentials.allow(credential);
  }

  async stop(): Promise<void> {
    for (const fiber of this.fibers.splice(0).toReversed()) {
      await fiber.dispose();
    }
    this.logger.info('插件都停了');
    await this.server.close();
    this.logger.info('监听和连接都关了');
    await this.config.close();
    await this.logs.close();
  }
}

/**
 * 建 host：cordis 根上下文、日志文件、`hostId`、窗口凭据、配置 `ctx.config`、`ctx.remote` 和内置的 `host`、`fs`、`config`
 * 服务、WebSocket 服务。
 * 还没装插件、没监听。
 * @throws 数据目录建不了、`hostId` 文件坏了、凭据文件写不了时
 */
export async function createHost(options: HostOptions): Promise<Host> {
  const { home, hostVersion } = options;
  await mkdir(home, { recursive: true, mode: PRIVATE_DIRECTORY_MODE });
  const root = new Context();
  const logs = await exportLogsToFile(root, join(home, LOGS_DIRECTORY_NAME));
  const hostId = await loadHostId(home);
  const hostEpoch = newHostEpoch();
  const credentials = await issueWindowCredential(options.testCredentialFile);
  if (options.windowCredential !== undefined) {
    credentials.allow(options.windowCredential);
  }
  const hub = new RemoteHub(root);
  const timers = options.timers ?? SYSTEM_TIMERS;
  provideHostService(hub);
  await provideFsService(hub, { home, userHome: options.userHome, timers });
  const config = new HostConfigService(root, { home, timers });
  await config.start();
  provideConfigService(hub, config);
  const logger = root.logger('host');
  const server = new HostServer({
    hub,
    identity: { hostId, hostEpoch, hostVersion },
    credentials,
    timers,
    logger,
  });
  logger.info('host %s 启动（%s，版本 %s）', hostId, hostEpoch, hostVersion);
  const identity = { hostId, hostEpoch };
  return new RunningHost({ root, server, config, credentials, logs, identity });
}
