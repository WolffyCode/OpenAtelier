import {
  _electron as electron,
  expect,
  type ElectronApplication,
  type Page,
} from '@playwright/test';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

// electron 包导出的是可执行文件的路径；第一次取时会下载二进制
const desktopRequire = createRequire(new URL('../../apps/desktop/package.json', import.meta.url));
const electronExecutable: string = desktopRequire('electron');
// Electron 只认目录或 .js 文件作入口，所以传 apps/desktop 目录，由它 package.json 的 main 指向 TS 源码
const desktopApp = fileURLToPath(new URL('../../apps/desktop/', import.meta.url));

/** 设了 `OPENATELIER_HOME` 时，Mac 客户端自己的数据放在它下面的这个子目录（apps/desktop/src/main.ts）。 */
export const DESKTOP_DATA_DIRECTORY = 'desktop';

/** 设了 `OPENATELIER_HOME` 时，应用和它拉起的 host 用的 `HOME` 放在它下面的这个子目录（测试自己定的）。 */
const USER_HOME_DIRECTORY = 'user';

// 等还带着这条用例数据目录的进程退干净：host 最多停 10 秒（apps/host 的 STOP_TIMEOUT_MS），加上余量
const HOME_RELEASE_TIMEOUT_MS = 30_000;
const HOME_POLL_MS = 200;
const runFile = promisify(execFile);
const PROCESS_TABLE_BUFFER_BYTES = 16_777_216;

/**
 * 还有没有进程带着这个数据目录。应用拉起的 host 和内部引擎都把它放在环境变量里（`ps -E` 把每个进程的
 * 环境变量接在命令行后面），所以认得出是不是这条用例留下的。
 */
async function isHeldByAnyProcess(home: string): Promise<boolean> {
  const { stdout } = await runFile(
    'ps',
    ['-E', '-o', 'command=', '-U', String(process.getuid?.())],
    {
      maxBuffer: PROCESS_TABLE_BUFFER_BYTES,
    },
  );
  return stdout.includes(home);
}

// 传了 env 就不再继承测试进程的环境变量，要自己带上；Electron 只收字符串的值。
// 应用会拉起 host 和内部引擎（需求 0037），HOME 也指到临时目录，它们碰不到真实用户的配置和登录信息
function environmentWithHome(home: string): Record<string, string> {
  const inherited = Object.entries(process.env).filter(
    (entry): entry is [string, string] => entry[1] !== undefined,
  );
  return {
    ...Object.fromEntries(inherited),
    OPENATELIER_HOME: home,
    HOME: join(home, USER_HOME_DIRECTORY),
  };
}

/**
 * 一台「测试用的 Mac 客户端」：数据目录是临时的，页面会往它里面写 IndexedDB，所以每条用例一份，
 * 用完删掉（硬规则 7：测试不碰真实的用户数据）。
 */
export class DesktopUnderTest {
  /** 这条用例的 `OPENATELIER_HOME`。 */
  home = '';
  private readonly running = new Set<ElectronApplication>();

  /** 建临时数据目录；在 `beforeEach` 里调。 */
  async setUp(): Promise<void> {
    this.home = await mkdtemp(join(tmpdir(), 'openatelier-desktop-'));
    await mkdir(join(this.home, USER_HOME_DIRECTORY));
  }

  /** 关掉还开着的应用，删掉临时数据目录；在 `afterEach` 里调。 */
  async tearDown(): Promise<void> {
    // 用例中途失败时应用可能还开着：先关掉，数据目录才删得干净
    await Promise.all([...this.running].map((app) => app.close()));
    this.running.clear();
    await this.whenHomeIsReleased();
    await rm(this.home, { recursive: true, force: true });
  }

  /**
   * 等到没有进程还带着这条用例的数据目录。Playwright 的 `close()` 回来时，应用拉起的 host 和内部引擎
   * 还在退（它们是独立的进程）：这时候删数据目录，引擎的 schedule 服务会把 `engine/schedules` 建回来，
   * 删到最后就报 ENOTEMPTY。
   * @throws 等满还有人带着它时（那就是真没退干净，别盖过去）
   */
  private async whenHomeIsReleased(): Promise<void> {
    const deadline = Date.now() + HOME_RELEASE_TIMEOUT_MS;
    while (await isHeldByAnyProcess(this.home)) {
      if (Date.now() > deadline) {
        throw new Error(
          `等了 ${HOME_RELEASE_TIMEOUT_MS} 毫秒，还有进程带着 ${this.home}：应用没退干净`,
        );
      }
      await sleep(HOME_POLL_MS);
    }
  }

  /** 启动应用，等页面上的脚本跑完。 */
  async launch(): Promise<{ app: ElectronApplication; window: Page }> {
    const app = await electron.launch({
      executablePath: electronExecutable,
      args: [desktopApp],
      env: environmentWithHome(this.home),
    });
    this.running.add(app);
    const window = await app.firstWindow();
    await expect(window.locator('body')).toHaveAttribute('data-ready', 'true');
    return { app, window };
  }

  /** 启动应用，并确认页面是测试构建（有测试钩子）。 */
  async launchWithTestHook(): Promise<{ app: ElectronApplication; window: Page }> {
    const launched = await this.launch();
    const hasTestHook = await launched.window.evaluate(
      () => globalThis.openatelierTest !== undefined,
    );
    if (!hasTestHook) {
      throw new Error('页面上没有测试钩子：要先跑测试构建，用 pnpm test:desktop 跑');
    }
    return launched;
  }

  /** 关掉一个应用。 */
  async quit(app: ElectronApplication): Promise<void> {
    await app.close();
    this.running.delete(app);
  }
}
