import { execFile } from 'node:child_process';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const runFile = promisify(execFile);

// testkit 不能 import 脚本，打包照起 host 的做法（host-process.ts）起子进程跑仓库里的脚本
const REPOSITORY_ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
const PACK_SCRIPT = fileURLToPath(
  new URL('../../../../scripts/plugins/testing/pack-fixture.ts', import.meta.url),
);
const KEY_FILE_MODE = 0o600;
/** 打包要构建、跑记录子进程，输出可能不少。 */
const MAX_OUTPUT_BYTES = 16_777_216; // 16 MiB
/**
 * 打一个包实测约 0.5 秒；卡住时一分钟就杀掉，比用例的时限短，子进程不会留在后台（0243 一审 S4）。
 */
const PACK_TIMEOUT_MS = 60_000;

/** 仓库里能现打的插件源码（需求 0243）：两个 demo 的 v1，四个个人插件夹具。路径相对仓库根。 */
export const PLUGIN_SOURCES = {
  demoService: 'plugins/demo-service',
  demoCard: 'plugins/demo-card',
  greeterNew: 'tests/fixtures/plugins/greeter-new',
  greeterPlain: 'tests/fixtures/plugins/greeter-plain',
  greeterTakes: 'tests/fixtures/plugins/greeter-takes',
  badge: 'tests/fixtures/plugins/badge',
} as const;

/**
 * 盖在源码的临时副本上的文件：路径相对插件目录；值是新内容，或者从原来的内容算新内容。K13b 的 demo v2 也用它。
 */
export type PluginOverlay = Readonly<Record<string, string | ((original: string) => string)>>;

/**
 * 「import 时就让 host 退出」那一版演示服务（设计第 13.3 节，验第 10.6 节第 8 条「host 启动时看到上次留下的 trial」）：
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

function isPackedPlugin(value: unknown): value is PackedPlugin {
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

/** 把源码拷进临时目录、盖上覆盖。拷贝里 node_modules 的链接换成绝对路径，在仓库外照样找得到依赖。 */
async function overlaidCopyOf(
  source: string,
  overlay: PluginOverlay,
  workDirectory: string,
): Promise<string> {
  const copy = join(workDirectory, basename(source));
  await cp(source, copy, { recursive: true, verbatimSymlinks: false });
  for (const [path, content] of Object.entries(overlay)) {
    const file = join(copy, path);
    const text = typeof content === 'string' ? content : content(await readFile(file, 'utf8'));
    await writeFile(file, text);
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
    const source = resolve(REPOSITORY_ROOT, request.source);
    const directory =
      request.overlay === undefined
        ? source
        : await overlaidCopyOf(source, request.overlay, workDirectory);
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
