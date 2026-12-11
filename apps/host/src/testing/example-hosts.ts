// 契约测试的两种 host：真实进程（经 testkit 起 example-host.ts），和同一个进程里直接用 host-core 建的。
// 协议行为两种都跑一遍：真实进程验入口，进程内的能注入时钟、能收覆盖率。
import { mkdir, mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHost, type HostTimers } from '@openatelier/host-core';
import {
  installPluginFixture,
  removePluginHome,
  startHostProcess,
} from '@openatelier/testkit/node';
import { exampleServices } from './example-services.ts';

/** 挂着示例服务、正在跑的 host。 */
export interface ExampleHost {
  readonly url: string;
  readonly hostId: string;
  readonly credential: string;
  readonly logFile: string;
  /** 数据目录（`OPENATELIER_HOME`）。 */
  readonly home: string;
  /** 用户的主目录：临时目录，测试在里面摆用户的文件。 */
  readonly userHome: string;
  stop(): Promise<void>;
}

/**
 * 建一个数据目录，插件仓里先放好这几个夹具（插件目录，相对仓库根），host 起来时照真的装载路登记它们；不给就不建，
 * 由 host 自己用临时目录。
 */
async function homeWithPlugins(plugins: readonly string[]): Promise<string | undefined> {
  if (plugins.length === 0) {
    return undefined;
  }
  const home = await mkdtemp(join(tmpdir(), 'openatelier-example-home-'));
  for (const source of plugins) {
    await installPluginFixture({ source, home });
  }
  return home;
}

/** 起一个挂着示例服务的真实 host 进程；`plugins` 是先放进插件仓的夹具。 */
export async function startExampleHostProcess(
  plugins: readonly string[] = [],
): Promise<ExampleHost> {
  const home = await homeWithPlugins(plugins);
  const host = await startHostProcess({
    entry: new URL('example-host.ts', import.meta.url),
    ...(home === undefined ? {} : { home }),
  });
  return {
    url: host.url,
    hostId: host.hostId,
    credential: host.credential,
    logFile: host.logFile,
    home: host.home,
    userHome: host.userHome,
    async stop() {
      await host.stop();
      if (home !== undefined) {
        await removePluginHome(home);
      }
    },
  };
}

/** 在测试进程里建一个挂着示例服务的 host；`timers` 给了就用它计时，`plugins` 是先放进插件仓的夹具。 */
export async function startExampleHostInProcess(
  timers?: HostTimers,
  plugins: readonly string[] = [],
): Promise<ExampleHost> {
  const root = await mkdtemp(join(tmpdir(), 'openatelier-host-core-'));
  const credentialFile = join(root, 'credential');
  const userHome = join(root, 'home');
  const home = join(root, 'data');
  await mkdir(userHome);
  // 跟 host 自己建的一样只给自己读写；先建好，插件仓要放在它下面
  await mkdir(home, { mode: PRIVATE_DIRECTORY_MODE });
  for (const source of plugins) {
    await installPluginFixture({ source, home });
  }
  const host = await createHost({
    home,
    userHome,
    appVersion: '0.0.0-alpha',
    testServices: [exampleServices],
    isSafeMode: false,
    testCredentialFile: credentialFile,
    ...(timers === undefined ? {} : { timers }),
  });
  await host.startPlugins();
  const port = await host.listen(0);
  return {
    url: `ws://127.0.0.1:${port}/ws`,
    hostId: host.hostId,
    credential: await readFile(credentialFile, 'utf8'),
    logFile: host.logFile,
    home,
    userHome,
    async stop() {
      await host.stop();
      await removePluginHome(root);
    },
  };
}

const PRIVATE_DIRECTORY_MODE = 0o700;

interface ScheduledTimer {
  readonly at: number;
  readonly callback: () => void;
}

/** 手动推进的时钟和计时器：测 15 秒握手超时、45 秒心跳租约时不真等。 */
export class ManualTimers implements HostTimers {
  private current = 0;
  private scheduled: ScheduledTimer[] = [];

  now(): number {
    return this.current;
  }

  schedule(callback: () => void, delayMs: number): () => void {
    const timer = { at: this.current + delayMs, callback };
    this.scheduled.push(timer);
    return () => {
      this.scheduled = this.scheduled.filter((candidate) => candidate !== timer);
    };
  }

  /** 往前推 `milliseconds`，到点的按时间顺序调。 */
  advance(milliseconds: number): void {
    const target = this.current + milliseconds;
    for (;;) {
      const due = this.scheduled
        .filter((timer) => timer.at <= target)
        .toSorted((first, second) => first.at - second.at)[0];
      if (due === undefined) {
        break;
      }
      this.scheduled = this.scheduled.filter((timer) => timer !== due);
      this.current = due.at;
      due.callback();
    }
    this.current = target;
  }
}
