import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { createServer, type Socket } from 'node:net';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const POLL_MS = 10;
const EXECUTABLE_MODE = 0o755;

// 只在测试的 PATH 里代替 sleep。真实换包脚本、轮询次数和超时分支都不改，何时推进由父测试决定。
const SLEEP_CLIENT = `import { connect } from 'node:net';
const socket = connect(Number(process.env.OA_SWAP_CLOCK_PORT), '127.0.0.1');
socket.once('error', () => process.exit(1));
socket.once('data', () => socket.end());
socket.once('end', () => process.exit(0));
`;
const SLEEP_COMMAND = `#!/bin/sh
# 只接受换包脚本的单步等待；新调用方式必须显式更新夹具，不能被替身悄悄放行。
if [ "$#" -ne 1 ] || [ "$1" != '0.2' ]; then exit 64; fi
exec "\${OA_SWAP_CLOCK_NODE}" "\${OA_SWAP_CLOCK_CLIENT}"
`;

interface ClockOptions {
  readonly root: string;
  readonly trialFile: string;
  /** 假应用写完 pid、试用记录副本和健康标记以后才写这个握手文件。 */
  readonly readyFile: string;
  readonly afterReady?: (() => void) | undefined;
}

/** 让测试的慢调度不消耗换包脚本的健康等待预算；失败场景就绪以后照常逐步耗尽预算。 */
class SwapClock {
  readonly #options: ClockOptions;
  readonly #controller = new AbortController();
  readonly #sockets = new Set<Socket>();
  #ready: Promise<void> | undefined;
  readonly errors: string[] = [];

  constructor(options: ClockOptions) {
    this.#options = options;
  }

  connect(socket: Socket): void {
    this.#sockets.add(socket);
    socket.once('close', () => this.#sockets.delete(socket));
    socket.on('error', (error) => this.errors.push(error.message));
    void this.#tick(socket).catch((error: unknown) => {
      // 脚本已退出时 close 中止未完成的握手；其余失败保留给断言。
      if (!this.#controller.signal.aborted) {
        this.errors.push(error instanceof Error ? error.message : String(error));
      }
      socket.destroy();
    });
  }

  close(): void {
    this.#controller.abort();
    for (const socket of this.#sockets) {
      socket.destroy();
    }
  }

  async #tick(socket: Socket): Promise<void> {
    // 试用记录出现之前是等旧进程/host 退出，不需要等待尚未启动的新应用。
    if (existsSync(this.#options.trialFile)) {
      this.#ready ??= this.#waitForReady();
      await this.#ready;
    }
    socket.end('tick');
  }

  async #waitForReady(): Promise<void> {
    while (!existsSync(this.#options.readyFile)) {
      await sleep(POLL_MS, undefined, { signal: this.#controller.signal });
    }
    this.#options.afterReady?.();
  }
}

export async function startSwapClock(options: ClockOptions) {
  const clock = new SwapClock(options);
  const server = createServer((socket) => clock.connect(socket));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('换包测试时钟没有监听端口');
  }
  const bin = join(options.root, 'clock-bin');
  await mkdir(bin, { recursive: true });
  const client = join(bin, 'sleep.mjs');
  await writeFile(client, SLEEP_CLIENT);
  await writeFile(join(bin, 'sleep'), SLEEP_COMMAND, { mode: EXECUTABLE_MODE });
  return {
    environment: {
      PATH: `${bin}:${process.env.PATH ?? ''}`,
      OA_SWAP_CLOCK_NODE: process.execPath,
      OA_SWAP_CLOCK_CLIENT: client,
      OA_SWAP_CLOCK_PORT: String(address.port),
    },
    errors: clock.errors,
    async close() {
      clock.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
