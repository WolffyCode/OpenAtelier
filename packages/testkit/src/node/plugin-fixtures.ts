import { existsSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { startHostProcess, type HostProcess, type HostProcessOptions } from './host-process.ts';
import { TEST_SIGNING_KEY_PEM, testTrustEnvironmentOf } from './test-signing.ts';

const runFile = promisify(execFile);

// testkit 不能 import 脚本，打包照起 host 的做法（host-process.ts）起子进程跑仓库里的脚本
const REPOSITORY_ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
// host 认的种子目录变量：名字照 apps/host 的 environment.ts（SEEDS_DIRECTORY_VARIABLE），testkit 不能依赖 apps/host
const SEEDS_DIRECTORY_VARIABLE = 'OPENATELIER_SEEDS_DIRECTORY';
const PACK_SCRIPT = fileURLToPath(
  new URL('../../../../scripts/plugins/testing/pack-fixture.ts', import.meta.url),
);
const PLACE_SCRIPT = fileURLToPath(
  new URL('../../../../scripts/plugins/testing/place-package.ts', import.meta.url),
);
/** 放进插件仓的夹具不给版本号时按这个打。 */
const FIXTURE_VERSION = '0.0.0-alpha';
const KEY_FILE_MODE = 0o600;
/** 打包要构建、跑记录子进程，输出可能不少。 */
const MAX_OUTPUT_BYTES = 16_777_216; // 16 MiB
/**
 * 打一个包实测约 0.5 秒；卡住时一分钟就杀掉，比用例的时限短，子进程不会留在后台（0243 一审 S4）。
 */
const PACK_TIMEOUT_MS = 60_000;

/** 删测试目录遇到 ENOTEMPTY 时重试几次、隔多久。 */
const REMOVE_RETRIES = 5;
const REMOVE_RETRY_DELAY_MS = 500;

/**
 * 仓库里能现打的插件源码（需求 0243、0248、0252）：两个回声夹具（系统插件、官方插件，需求 0295），demo-backend、config-toggle 两个要放进 host 的个人插件夹具，
 * 六个个人插件夹具（四个插口子的、两个存取密钥的），界面插件夹具，往设置里挂页的个人插件夹具（需求 0270）。路径相对仓库根。
 */
export const PLUGIN_SOURCES = {
  echoService: 'tests/fixtures/plugins/test-echo',
  echoCard: 'tests/fixtures/plugins/test-echo-card',
  demoBackend: 'tests/fixtures/plugins/demo-backend',
  configToggle: 'tests/fixtures/plugins/config-toggle',
  greeterNew: 'tests/fixtures/plugins/greeter-new',
  greeterPlain: 'tests/fixtures/plugins/greeter-plain',
  greeterTakes: 'tests/fixtures/plugins/greeter-takes',
  badge: 'tests/fixtures/plugins/badge',
  secretKeeper: 'tests/fixtures/plugins/secret-keeper',
  secretThief: 'tests/fixtures/plugins/secret-thief',
  uiRole: 'tests/fixtures/plugins/test-canvas',
  settingsPage: 'tests/fixtures/plugins/test-settings-page',
} as const;

/**
 * 盖一个文件的一步：新内容；从原来的内容算新内容；或者整份拷仓库里的一个文件（`copyFrom` 相对仓库根，新加的文件用它）。
 */
export type OverlayStep = string | ((original: string) => string) | { readonly copyFrom: string };

/**
 * 盖在源码的临时副本上的文件：路径相对插件目录；一个文件可以按顺序盖几步（{@link combineOverlays} 拼出来的）。
 * 回声夹具的 v2、坏的 v3 也用它。
 */
export type PluginOverlay = Readonly<Record<string, OverlayStep | readonly OverlayStep[]>>;

// Array.isArray 收窄不了只读数组，单写一个判断
function isStepList(
  content: OverlayStep | readonly OverlayStep[],
): content is readonly OverlayStep[] {
  return Array.isArray(content);
}

function stepsOf(content: OverlayStep | readonly OverlayStep[]): readonly OverlayStep[] {
  return isStepList(content) ? content : [content];
}

/** 几份覆盖按顺序叠起来：同一个文件先盖前面那份、再盖后面那份。 */
export function combineOverlays(...overlays: readonly PluginOverlay[]): PluginOverlay {
  const combined: Record<string, OverlayStep[]> = {};
  for (const overlay of overlays) {
    for (const [path, content] of Object.entries(overlay)) {
      combined[path] = [...(combined[path] ?? []), ...stepsOf(content)];
    }
  }
  return combined;
}

/**
 * 「import 时就让 host 退出」那一版回声服务（设计第 13.3 节，验第 10.6 节第 8 条「host 启动时看到上次留下的 trial」）：
 * 后台入口的模块顶层就退出。只在带 `OPENATELIER_HOME` 的进程里退（testkit 起的 host 都带），打包的记录子进程不带它，
 * 所以打得出包；别的照 v1 原样，服务、口子都对得上源清单。
 *
 * 跟 host 有一处耦合（0243 一审 S3）：host 读完环境变量会删掉用不到的，`OPENATELIER_HOME` 现在留着
 * （`apps/host/src/environment.ts` 的 `USED_VARIABLES`）。哪天 host 读完就把它也删了，这一版就不声不响地不崩了，
 * 所以用它的测试（K5 的「崩在试用中」）要断言 host 真的以退出码 1 退出。
 */
export const CRASH_ON_IMPORT: PluginOverlay = {
  'src/host/index.ts': (original) =>
    `if (process.env['OPENATELIER_HOME'] !== undefined) {\n  process.exit(1);\n}\n${original}`,
};

/** 现打一个插件包要的东西。 */
export interface PluginFixtureRequest {
  /** 插件目录：相对仓库根（见 {@link PLUGIN_SOURCES}）或者绝对路径。 */
  readonly source: string;
  /** 完整版本号：同一份源码按不同版本号重打，测更新、热换、退回。 */
  readonly version: string;
  /** 包放哪；测试自己的临时目录，打出来的包不进仓库。 */
  readonly outDirectory: string;
  readonly overlay?: PluginOverlay;
  /** 测试钥匙的私钥（PEM）；不给就不签名，个人插件夹具就是这样。 */
  readonly signingKeyPem?: string;
}

/** 打好的一个包：插件 id、版本号、包和产物清单在哪、签没签。 */
export interface PackedPlugin {
  readonly id: string;
  readonly version: string;
  readonly file: string;
  readonly manifestFile: string;
  readonly isSigned: boolean;
}

/** 读回来的值是不是打好的包（打包命令打的那一行、整次运行的包清单都用它核）。 */
export function isPackedPlugin(value: unknown): value is PackedPlugin {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const fields = ['id', 'version', 'file', 'manifestFile'].map((field) =>
    Reflect.get(value, field),
  );
  return (
    fields.every((field) => typeof field === 'string') &&
    typeof Reflect.get(value, 'isSigned') === 'boolean'
  );
}

async function applyStep(step: OverlayStep, file: string): Promise<string> {
  if (typeof step === 'string') {
    return step;
  }
  if (typeof step === 'function') {
    return step(await readFile(file, 'utf8'));
  }
  return readFile(resolve(REPOSITORY_ROOT, step.copyFrom), 'utf8');
}

/**
 * 把插件源码（相对仓库根或绝对路径）拷进 `parentDirectory`、盖上覆盖，回拷贝的位置。拷贝里 node_modules 的链接换成
 * 绝对路径，在仓库外照样找得到依赖。打夹具包、给盖好的源码过类型检查都用它。
 */
export async function overlaidPluginCopy(
  source: string,
  overlay: PluginOverlay,
  parentDirectory: string,
): Promise<string> {
  const from = resolve(REPOSITORY_ROOT, source);
  const copy = join(parentDirectory, basename(from));
  await cp(from, copy, { recursive: true, verbatimSymlinks: false });
  for (const [path, content] of Object.entries(overlay)) {
    const file = join(copy, path);
    await mkdir(dirname(file), { recursive: true });
    try {
      for (const step of stepsOf(content)) {
        await writeFile(file, await applyStep(step, file));
      }
    } catch (error) {
      // 锚点对不上时报错只带锚点原文，补上是哪个插件的哪个文件，v1 改了以后好找
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error(`覆盖 ${basename(from)}/${path} 没盖上：${reason}`, { cause: error });
    }
  }
  return copy;
}

/**
 * 照 `pnpm package:plugin` 现打一个插件包（需求 0243）：版本号由测试定，可以盖覆盖，可以用测试钥匙签。
 * 只给测试用：包放进假 GitHub 或者本地导入，不进仓库。
 * @throws 打包、签名没过时（带打包命令说的原因）
 */
export async function packPluginFixture(request: PluginFixtureRequest): Promise<PackedPlugin> {
  const workDirectory = await mkdtemp(join(tmpdir(), 'openatelier-plugin-fixture-'));
  try {
    const directory =
      request.overlay === undefined
        ? resolve(REPOSITORY_ROOT, request.source)
        : await overlaidPluginCopy(request.source, request.overlay, workDirectory);
    const signing: string[] = [];
    if (request.signingKeyPem !== undefined) {
      const keyFile = join(workDirectory, 'signing-key.pem');
      await writeFile(keyFile, request.signingKeyPem, { mode: KEY_FILE_MODE });
      signing.push('--sign-key-file', keyFile);
    }
    const args = [directory, '--version', request.version, '--out', request.outDirectory];
    const { stdout } = await runFile(process.execPath, [PACK_SCRIPT, ...args, ...signing], {
      cwd: REPOSITORY_ROOT,
      maxBuffer: MAX_OUTPUT_BYTES,
      timeout: PACK_TIMEOUT_MS,
      killSignal: 'SIGKILL',
    });
    const packed: unknown = JSON.parse(stdout.trim().split('\n').at(-1) ?? '');
    if (!isPackedPlugin(packed)) {
      throw new Error(`打包命令回的不是打好的包：${stdout}`);
    }
    return packed;
  } finally {
    await rm(workDirectory, { recursive: true, force: true });
  }
}

/**
 * 放进插件仓的命令最后一行打的 `{ id, version }`。
 * @throws 那一行不是这个形状时
 */
function placedPluginOf(stdout: string): { readonly id: string; readonly version: string } {
  const placed: unknown = JSON.parse(stdout.trim().split('\n').at(-1) ?? '');
  const id: unknown =
    typeof placed === 'object' && placed !== null ? Reflect.get(placed, 'id') : undefined;
  const version: unknown =
    typeof placed === 'object' && placed !== null ? Reflect.get(placed, 'version') : undefined;
  if (typeof id !== 'string' || typeof version !== 'string') {
    throw new Error(`放进插件仓的命令回的不对：${stdout}`);
  }
  return { id, version };
}

/** 放进插件仓的一个插件：源码、版本号（不给是 `0.0.0-alpha`）、覆盖，签不签名。 */
export interface PlacedPluginRequest {
  /** 插件目录：相对仓库根（见 {@link PLUGIN_SOURCES}）或者绝对路径。 */
  readonly source: string;
  readonly version?: string;
  readonly overlay?: PluginOverlay;
  /**
   * 签上这个测试进程的钥匙，算市场来的（系统插件、`openatelier.` 开头的官方插件要，需求 0255）；不签的跟本地导入的个人插件
   * 一样。签了名的要放进 {@link startHostWithPlugins} 起的 host 里，它才认这把钥匙。
   */
  readonly isSigned?: boolean;
}

/**
 * 把打好的包放进数据目录 `home` 的插件仓、记成装着（需求 0252、0255）：签了名的算市场来的，没签名的跟本地导入的个人插件一样。
 * 起在这个数据目录上的 host 照真的装载路登记它。回放进去的插件 id 和版本号。
 * @throws 放进插件仓没成时（带命令说的原因）
 */
async function placePackedPlugin(
  packed: PackedPlugin,
  home: string,
): Promise<{ readonly id: string; readonly version: string }> {
  const origin = packed.isSigned ? 'market' : 'local';
  const { stdout } = await runFile(
    process.execPath,
    [PLACE_SCRIPT, packed.file, '--home', home, '--origin', origin],
    {
      cwd: REPOSITORY_ROOT,
      maxBuffer: MAX_OUTPUT_BYTES,
      timeout: PACK_TIMEOUT_MS,
      killSignal: 'SIGKILL',
    },
  );
  return placedPluginOf(stdout);
}

/**
 * 把一个插件现打成包（{@link packPluginFixture}）、放进数据目录 `home` 的插件仓，记成装着（需求 0252、0255）：起在这个数据目录
 * 上的 host 照真的装载路登记它，页面照真的路从 host 取它的前端部分。回放进去的插件 id 和版本号。
 * @throws 打包、放进插件仓没成时（带命令说的原因）
 */
export async function placePluginFixture(
  request: PlacedPluginRequest & { readonly home: string },
): Promise<{ readonly id: string; readonly version: string }> {
  const outDirectory = await mkdtemp(join(tmpdir(), 'openatelier-placed-fixture-'));
  try {
    const packed = await packPluginFixture({
      source: request.source,
      version: request.version ?? FIXTURE_VERSION,
      outDirectory,
      ...(request.overlay === undefined ? {} : { overlay: request.overlay }),
      ...(request.isSigned === true ? { signingKeyPem: TEST_SIGNING_KEY_PEM } : {}),
    });
    return await placePackedPlugin(packed, request.home);
  } finally {
    // 测试自己的临时目录：包放进插件仓以后就用不着了
    await rm(outDirectory, { recursive: true, force: true });
  }
}

/** 删掉装过插件的数据目录：插件仓的版本目录是只读的，先放开再删（测试自己的临时目录）。 */
export async function removePluginHome(home: string): Promise<void> {
  // 停两次 host 时第二次已经删过了
  if (!existsSync(home)) {
    return;
  }
  await runFile('chmod', ['-R', 'u+rwx', home]);
  // 刚停的进程可能还在落盘，删到一半遇到 ENOTEMPTY：重试几次
  await rm(home, {
    recursive: true,
    force: true,
    maxRetries: REMOVE_RETRIES,
    retryDelay: REMOVE_RETRY_DELAY_MS,
  });
}

/** 往数据目录 `home` 的插件仓里放好打好的包和现打的插件；回放没放签了名的。 */
async function fillPluginStore(
  home: string,
  packages: readonly PackedPlugin[],
  plugins: readonly (string | PlacedPluginRequest)[],
): Promise<boolean> {
  for (const packed of packages) {
    await placePackedPlugin(packed, home);
  }
  for (const plugin of plugins) {
    const request = typeof plugin === 'string' ? { source: plugin } : plugin;
    await placePluginFixture({ ...request, home });
  }
  return (
    packages.some((packed) => packed.isSigned) ||
    plugins.some((plugin) => typeof plugin !== 'string' && plugin.isSigned === true)
  );
}

/**
 * 起一台真实 host 进程，插件仓里先放好这几个插件（见 {@link placePluginFixture}；只写源码的不签名、按 `0.0.0-alpha` 打）和
 * 已经打好的包（`packages`，整次端到端运行打一次的那些，需求 0266），host 认这个测试进程的签名钥匙，签了名的系统、官方插件照真的
 * 规矩加载（需求 0255）。不给 `home` 就建临时的，停的时候连它一起删；给了就装进它、不删（调用方自己收拾）。
 */
export async function startHostWithPlugins(
  options: HostProcessOptions & {
    readonly plugins: readonly (string | PlacedPluginRequest)[];
    readonly packages?: readonly PackedPlugin[];
    /** 给了就按 beta 版本起、总清单从这个假市场拉（见 plugin-market.ts），能经 host 装、更新插件。 */
    readonly market?: { readonly baseUrl: string };
    /** 种子目录（需求 0283）：host 当它是安装包带的插件包，要用测试钥匙签（见 ui-system-plugins.ts 的 `writeTestSeeds`）。 */
    readonly seedsDirectory?: string;
  },
): Promise<HostProcess> {
  const { plugins, packages = [], market, seedsDirectory, env, ...hostOptions } = options;
  const ownHome =
    hostOptions.home === undefined
      ? await mkdtemp(join(tmpdir(), 'openatelier-host-plugins-'))
      : undefined;
  const home = hostOptions.home ?? ownHome ?? '';
  const hasSigned = await fillPluginStore(home, packages, plugins);
  // 只有放了签名插件、接了假市场、带了种子、接着用调用方给的数据目录（插件仓里可能有上次放的签名插件，测重起）才交更新上下文：
  // 别的测试的 host 照旧不带它
  const hasSeeds = seedsDirectory !== undefined;
  const isTrusting = hasSigned || market !== undefined || hasSeeds || ownHome === undefined;
  const trust = isTrusting ? testTrustEnvironmentOf(market) : {};
  const seeds = hasSeeds ? { [SEEDS_DIRECTORY_VARIABLE]: seedsDirectory } : {};
  const host = await startHostProcess({
    ...hostOptions,
    home,
    env: { ...trust, ...seeds, ...env },
  });
  return {
    ...host,
    async stop() {
      const exit = await host.stop();
      if (ownHome !== undefined) {
        await removePluginHome(ownHome);
      }
      return exit;
    },
  };
}
