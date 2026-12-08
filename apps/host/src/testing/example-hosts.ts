// 契约测试的两种 host：真实进程（经 testkit 起 example-host.ts），和同一个进程里直接用 host-core 建的。
// 协议行为两种都跑一遍：真实进程验入口，进程内的能注入时钟、能收覆盖率。
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createHost,
  readPluginDirectory,
  type HostTimers,
  type PluginCandidate,
} from '@openatelier/host-core';
import { startHostProcess } from '@openatelier/testkit/node';
import * as examplePlugin from './example-plugin.ts';
import { exampleContract, exampleControlContract } from './example-plugin.ts';
import { testCandidate } from './test-candidates.ts';

/** 示例插件当出厂插件装：它提供短名的 `example`、`exampleControl`。 */
export const EXAMPLE_PLUGINS: readonly PluginCandidate[] = [
  testCandidate({
    id: 'openatelier.example',
    name: '示例插件',
    provides: [exampleContract.name, exampleControlContract.name],
    module: examplePlugin,
  }),
];

/** 测试入口共用的候选：示例服务作为出厂项，卡片夹具的配置分类走真实第三方目录加载。 */
export async function examplePlugins(): Promise<readonly PluginCandidate[]> {
  const directory = fileURLToPath(
    new URL('../../../../tests/fixtures/plugins/test-cards/', import.meta.url),
  );
  return [...EXAMPLE_PLUGINS, await readPluginDirectory(directory)];
}

/** 装了示例插件、正在跑的 host。 */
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

/** 起一个装了示例插件的真实 host 进程。 */
export async function startExampleHostProcess(): Promise<ExampleHost> {
  const host = await startHostProcess({ entry: new URL('example-host.ts', import.meta.url) });
  return {
    url: host.url,
    hostId: host.hostId,
    credential: host.credential,
    logFile: host.logFile,
    home: host.home,
    userHome: host.userHome,
    async stop() {
      await host.stop();
    },
  };
}

/** 在测试进程里建一个装了示例插件的 host；`timers` 给了就用它计时。 */
export async function startExampleHostInProcess(timers?: HostTimers): Promise<ExampleHost> {
  const root = await mkdtemp(join(tmpdir(), 'openatelier-host-core-'));
  const credentialFile = join(root, 'credential');
  const userHome = join(root, 'home');
  await mkdir(userHome);
  const host = await createHost({
    home: join(root, 'data'),
    userHome,
    appVersion: '0.0.0-alpha',
    plugins: await examplePlugins(),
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
    home: join(root, 'data'),
    userHome,
    async stop() {
      await host.stop();
      await rm(root, { recursive: true, force: true });
    },
  };
}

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
