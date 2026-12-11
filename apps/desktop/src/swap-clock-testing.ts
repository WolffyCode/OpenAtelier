import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { createServer, type Socket } from 'node:net';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const POLL_MS = 10;
const EXECUTABLE_MODE = 0o755;
/** 换包脚本唯一的等待写法 `sleep "${TICK_SECONDS}"`（update/swap.sh）。 */
const SCRIPT_TICK_ARGUMENTS = ['0.2'];
/**
 * 假应用最慢多久写就绪文件。要比用例时限（vitest.config.ts 的 NODE_TEST_TIMEOUT_MS，30 秒）短得多：
 * 到时把原因记进 errors 再放行，脚本照常退回并结束，用例在自己的时限内带着说明失败。
 */
const READY_TIMEOUT_MS = 10_000;

// 只在测试的 PATH 里代替 sleep：参数原样交给父测试判断，何时推进也由父测试决定。真实换包脚本、轮询次数和超时分支都不改。
const SLEEP_CLIENT = `import { connect } from 'node:net';
const socket = connect(Number(process.env.OA_SWAP_CLOCK_PORT), '127.0.0.1');
socket.once('error', () => process.exit(1));
socket.once('connect', () => socket.write(JSON.stringify(process.argv.slice(2)) + '\\n'));
socket.once('data', () => socket.end());
socket.once('end', () => process.exit(0));
`;
const SLEEP_COMMAND = `#!/bin/sh
exec "\${OA_SWAP_CLOCK_NODE}" "\${OA_SWAP_CLOCK_CLIENT}" "$@"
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
    const sleepArguments = await readArguments(socket);
    // 步长一改，替身照样放行，但要让用例失败：不然成功用例会报成「没起好、退回」，跟原来的偶发分不出来
    const isScriptTick = JSON.stringify(sleepArguments) === JSON.stringify(SCRIPT_TICK_ARGUMENTS);
    if (!isScriptTick) {
      this.errors.push(
        `sleep 替身收到不认的参数 ${JSON.stringify(sleepArguments)}，只认换包脚本的单步 ${JSON.stringify(SCRIPT_TICK_ARGUMENTS)}；脚本改了等待方式就同步改这个夹具`,
      );
    }
    // 试用记录是脚本挪包前同步写的，从它出现到打开新版之间没有 sleep，之后的每一步都是健康等待或退回。
    // 不看新版的 pid 文件：新版在后台起，健康等待的头几步可能先于它写 pid，那时放行就又在消耗预算。
    if (existsSync(this.#options.trialFile)) {
      this.#ready ??= this.#waitForReady();
      await this.#ready;
    }
    socket.end('tick');
  }

  async #waitForReady(): Promise<void> {
    const deadline = Date.now() + READY_TIMEOUT_MS;
    while (!existsSync(this.#options.readyFile)) {
      if (Date.now() > deadline) {
        // 不调 afterReady：用例要的干预时机已经错过，放行只为让脚本跑完、用例带着这条说明失败
        this.errors.push(
          `假应用 ${String(READY_TIMEOUT_MS)} 毫秒内没写就绪文件 ${this.#options.readyFile}，已放行换包脚本`,
        );
        return;
      }
      await sleep(POLL_MS, undefined, { signal: this.#controller.signal });
    }
    this.#options.afterReady?.();
  }
}

/** 读替身发来的一行 JSON：它这次 sleep 收到的参数。 */
// 不用 for await：中途 return 会销毁 socket，后面就回不了 tick
function readArguments(socket: Socket): Promise<unknown> {
  socket.setEncoding('utf8');
  return new Promise((resolve, reject) => {
    let received = '';
    const onData = (chunk: string) => {
      received += chunk;
      const lineEnd = received.indexOf('\n');
      if (lineEnd === -1) {
        return;
      }
      socket.off('data', onData);
      socket.off('close', onClose);
      try {
        resolve(JSON.parse(received.slice(0, lineEnd)));
      } catch (error) {
        reject(error);
      }
    };
    const onClose = () =>
      reject(new Error(`sleep 替身没发完参数就断开了，收到 ${JSON.stringify(received)}`));
    socket.on('data', onData);
    socket.once('close', onClose);
  });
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
