/**
 * `pnpm package:app`：打 Mac 版（需求 0224）。本机和 CI 跑同一条命令：
 * 构建页面（写出 app.json）→ 把 host 和主进程打成 JS → 单独装内部引擎的包 → electron-builder 只出目录、不签 →
 * 签名 → 打包检查 → zip（不带扩展属性）→ 无窗口冒烟 → 打印版本、大小、sha256。
 *
 * 签名：环境变量 `OA_MAC_SIGNING_P12`（base64）和 `OA_MAC_SIGNING_P12_PASSWORD`（CI），或者 `--p12`、`--p12-password-file`
 * （本机从加密映像里拿）；应用认的两张证书读 `scripts/release/signing.json`。都没有就 ad-hoc 签并警告。
 * 选项：`--test`（测试包：认测试用的环境变量）、`--version <完整版本号>`（测试包指定版本）、`--empty-shell`（不编进任何
 * 插件，只验「0 个插件也能起来」）、`--out <目录>`（默认 dist/app）、`--signing-config <文件>`、`--skip-smoke`。
 */
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { parseVersion } from '@openatelier/sdk';
import { ENGINE_PLUGIN_PACKAGE } from '../lib/engine-declaration.ts';
import { buildHostBundle, buildMainBundle, MAIN_BUNDLE_FILE } from './bundles.ts';
import { checkPackagedApp, checkZip, type PackageCheck } from './package-checks.ts';
import { appRequirementOf, signApp, type SigningIdentity } from './sign-app.ts';
import { readSigningConfig, SIGNING_CONFIG_FILE } from './signing-keys.ts';

const REPOSITORY = resolve(import.meta.dirname, '..', '..');
const DEFAULT_OUT = join(REPOSITORY, 'dist', 'app');
const ARCHITECTURE = 'arm64';
const MINIMUM_SYSTEM_VERSION = '13.0';
const PRIVATE_FILE_MODE = 0o600;
const SMOKE_TIMEOUT_MS = 90_000;
const SMOKE_POLL_MS = 500;
const QUIT_TIMEOUT_MS = 30_000;
const MEBIBYTE = 1_048_576;
const FAILED = 1;
const JSON_INDENT = 2;
/** host 日志里插件起不来的那一行（host-core 的插件服务写的）。 */
const PLUGIN_FAILURE_MARKER = '次失败';
// 文稿、桌面、下载这几个文件夹第一次读时系统会问，问的时候显示这几句
const FOLDER_USAGE = {
  NSDocumentsFolderUsageDescription: 'OpenAtelier 要读写你在画布上打开的「文稿」里的文件。',
  NSDesktopFolderUsageDescription: 'OpenAtelier 要读写你在画布上打开的「桌面」上的文件。',
  NSDownloadsFolderUsageDescription: 'OpenAtelier 要读写你在画布上打开的「下载」里的文件。',
};

interface AppInfo {
  readonly version: string;
  readonly identity: { readonly appName: string; readonly bundleId: string };
}

function run(command: string, args: readonly string[], env: NodeJS.ProcessEnv = process.env): void {
  execFileSync(command, args, { cwd: REPOSITORY, stdio: 'inherit', env });
}

function step(message: string): void {
  console.log(`\n▶ ${message}`);
}

function readAppInfo(webDirectory: string): AppInfo {
  const value: unknown = JSON.parse(readFileSync(join(webDirectory, 'app.json'), 'utf8'));
  const version = Reflect.get(Object(value), 'version');
  const identity: unknown = Reflect.get(Object(value), 'identity');
  const appName = Reflect.get(Object(identity), 'appName');
  const bundleId = Reflect.get(Object(identity), 'bundleId');
  if (typeof version !== 'string' || typeof appName !== 'string' || typeof bundleId !== 'string') {
    throw new TypeError('页面构建写出的 app.json 里没有版本或应用身份');
  }
  return { version, identity: { appName, bundleId } };
}

function coreVersionOf(version: string): string {
  const { major, minor, patch } = parseVersion(version);
  return `${String(major)}.${String(minor)}.${String(patch)}`;
}

function buildWeb(webDirectory: string, options: Options): AppInfo {
  const env = {
    ...process.env,
    ...(options.version === undefined ? {} : { OPENATELIER_APP_VERSION: options.version }),
    ...(options.isTest ? { OPENATELIER_TEST_HOOKS: '1' } : {}),
    ...(options.isEmptyShell ? { OPENATELIER_EMPTY_SHELL: '1' } : {}),
  };
  run(
    'pnpm',
    [
      '--filter',
      '@openatelier/web',
      'exec',
      'vite',
      'build',
      '--outDir',
      webDirectory,
      '--emptyOutDir',
    ],
    env,
  );
  return readAppInfo(webDirectory);
}

/** 内部引擎的包和它的依赖：照锁文件装一棵扁平的 node_modules，不带符号链接，放进应用包。 */
function deployEngineModules(staging: string, target: string): void {
  const deployDirectory = join(staging, 'engine-deploy');
  run('pnpm', [
    '--filter',
    ENGINE_PLUGIN_PACKAGE,
    'deploy',
    '--prod',
    '--config.node-linker=hoisted',
    deployDirectory,
  ]);
  renameSync(join(deployDirectory, 'node_modules'), target);
}

function writeAppPackage(appDirectory: string, info: AppInfo): void {
  const appPackage = {
    name: 'openatelier',
    productName: info.identity.appName,
    version: coreVersionOf(info.version),
    private: true,
    type: 'module',
    main: MAIN_BUNDLE_FILE,
  };
  writeFileSync(
    join(appDirectory, 'package.json'),
    `${JSON.stringify(appPackage, null, JSON_INDENT)}\n`,
  );
}

function electronVersion(): string {
  const desktop: unknown = JSON.parse(
    readFileSync(join(REPOSITORY, 'apps/desktop/package.json'), 'utf8'),
  );
  const version = Reflect.get(Object(Reflect.get(Object(desktop), 'devDependencies')), 'electron');
  if (typeof version !== 'string') {
    throw new TypeError('apps/desktop/package.json 里没写 Electron 的版本');
  }
  return version;
}

/** electron-builder 只出目录、不签名（签名我们自己做），用仓库里装好的 Electron，不另外下载。 */
function runElectronBuilder(staging: string, info: AppInfo): string {
  const coreVersion = coreVersionOf(info.version);
  const output = join(staging, 'builder');
  const config = {
    appId: info.identity.bundleId,
    productName: info.identity.appName,
    electronVersion: electronVersion(),
    electronDist: join(REPOSITORY, 'apps/desktop/node_modules/electron/dist'),
    directories: { output, app: join(staging, 'app') },
    asar: true,
    npmRebuild: false,
    publish: null,
    extraResources: [{ from: join(staging, 'resources'), to: 'app' }],
    mac: {
      target: 'dir',
      identity: null,
      category: 'public.app-category.developer-tools',
      minimumSystemVersion: MINIMUM_SYSTEM_VERSION,
      // 苹果要的版本号最多三个用点隔开的整数；不写的话会拿 package.json 的版本原样填
      bundleShortVersion: coreVersion,
      bundleVersion: coreVersion,
      extendInfo: FOLDER_USAGE,
    },
  };
  const configFile = join(staging, 'electron-builder.json');
  writeFileSync(configFile, JSON.stringify(config, null, JSON_INDENT));
  run('pnpm', [
    '--filter',
    '@openatelier/desktop',
    'exec',
    'electron-builder',
    '--mac',
    'dir',
    `--${ARCHITECTURE}`,
    '--config',
    configFile,
    '--projectDir',
    join(staging, 'app'),
  ]);
  const macOutput = join(output, `mac-${ARCHITECTURE}`);
  return join(macOutput, `${info.identity.appName}.app`);
}

/** 正式签名要的东西：从环境变量或命令行拿 p12；都没有就是 ad-hoc。p12 写进临时文件，权限 600，用完删。 */
function signingIdentityOf(options: Options, workDirectory: string): SigningIdentity | undefined {
  const fromEnvironment = process.env.OA_MAC_SIGNING_P12;
  if (fromEnvironment === undefined && options.p12 === undefined) {
    return undefined;
  }
  const config = readSigningConfig(options.signingConfig);
  const certificateSha1s = config.certificates.map((entry) => entry.sha1);
  if (fromEnvironment === undefined) {
    return {
      p12File: options.p12 ?? '',
      p12PasswordFile: options.p12PasswordFile ?? '',
      certificateSha1s,
    };
  }
  const p12File = join(workDirectory, 'signing.p12');
  const p12PasswordFile = join(workDirectory, 'p12-password.txt');
  writeFileSync(p12File, Buffer.from(fromEnvironment, 'base64'), { mode: PRIVATE_FILE_MODE });
  writeFileSync(p12PasswordFile, process.env.OA_MAC_SIGNING_P12_PASSWORD ?? '', {
    mode: PRIVATE_FILE_MODE,
  });
  return { p12File, p12PasswordFile, certificateSha1s };
}

function sign(appPath: string, info: AppInfo, options: Options): string | undefined {
  const workDirectory = mkdtempSync(join(tmpdir(), 'openatelier-signing-'));
  try {
    const identity = signingIdentityOf(options, workDirectory);
    if (identity === undefined) {
      console.warn('没给签名证书：ad-hoc 签。这个包更新不了、授权每次重来，只能自己试用');
    }
    signApp(appPath, identity);
    return identity === undefined
      ? undefined
      : appRequirementOf(info.identity.bundleId, identity.certificateSha1s);
  } finally {
    // 里面是 p12 的副本，签完立刻抹掉，不进废纸篓
    rmSync(workDirectory, { recursive: true, force: true });
  }
}

function report(checks: readonly PackageCheck[]): void {
  for (const check of checks) {
    const detail = check.detail === '' ? '' : `（${check.detail}）`;
    console.log(`  ${check.isPassed ? '通过' : '失败'}  ${check.item}${detail}`);
  }
  const failed = checks.filter((check) => !check.isPassed);
  if (failed.length > 0) {
    throw new Error(`打包检查有 ${String(failed.length)} 项没过`);
  }
}

function hostPortOf(home: string): number | undefined {
  const lockFile = join(home, 'host.lock');
  if (!existsSync(lockFile)) {
    return undefined;
  }
  const port: unknown = Reflect.get(Object(JSON.parse(readFileSync(lockFile, 'utf8'))), 'port');
  return typeof port === 'number' ? port : undefined;
}

function pluginFailuresIn(home: string): string[] {
  const logs = join(home, 'logs');
  if (!existsSync(logs)) {
    return [];
  }
  return readdirSync(logs)
    .flatMap((file) => readFileSync(join(logs, file), 'utf8').split('\n'))
    .filter((line) => line.includes(PLUGIN_FAILURE_MARKER));
}

/**
 * 无窗口冒烟：用临时数据目录打开打好的应用（窗口不显示、不进程序坞），等主进程拉起 host、插件都装上，再让它退出。
 * @throws 时限内没起好、有插件起不来、退出时没停干净
 */
async function smoke(appPath: string, info: AppInfo): Promise<void> {
  const home = mkdtempSync(join(tmpdir(), 'openatelier-smoke-'));
  mkdirSync(join(home, 'user'));
  const executable = join(appPath, 'Contents', 'MacOS', info.identity.appName);
  const app = spawn(executable, [], {
    env: {
      PATH: process.env.PATH,
      OPENATELIER_HOME: home,
      HOME: join(home, 'user'),
      OPENATELIER_TEST_HIDDEN: '1',
    },
    stdio: 'ignore',
  });
  const exited = new Promise<void>((done) => app.once('exit', () => done()));
  try {
    const deadline = Date.now() + SMOKE_TIMEOUT_MS;
    while (hostPortOf(home) === undefined) {
      if (Date.now() > deadline || app.exitCode !== null) {
        throw new Error(
          `${String(SMOKE_TIMEOUT_MS)} 毫秒内 host 没起好（应用${app.exitCode === null ? '还开着' : '已经退出'}）`,
        );
      }
      await sleep(SMOKE_POLL_MS);
    }
    const failures = pluginFailuresIn(home);
    if (failures.length > 0) {
      throw new Error(`有插件起不来：\n${failures.join('\n')}`);
    }
  } finally {
    app.kill('SIGTERM');
    await Promise.race([exited, sleep(QUIT_TIMEOUT_MS)]);
    // 只是冒烟用的临时数据目录，不进废纸篓
    rmSync(home, { recursive: true, force: true });
  }
}

function zip(appPath: string, out: string, info: AppInfo): string {
  const zipPath = join(out, `OpenAtelier-${info.version}-darwin-${ARCHITECTURE}.zip`);
  rmSync(zipPath, { force: true });
  // 保住框架里的符号链接；不带资源分叉和扩展属性（不然会多出几百条构建机上的 __MACOSX）
  run('ditto', [
    '-c',
    '-k',
    '--norsrc',
    '--noextattr',
    '--noqtn',
    '--keepParent',
    appPath,
    zipPath,
  ]);
  return zipPath;
}

interface Options {
  readonly isTest: boolean;
  readonly version: string | undefined;
  readonly isEmptyShell: boolean;
  readonly out: string;
  readonly signingConfig: string;
  readonly p12: string | undefined;
  readonly p12PasswordFile: string | undefined;
  readonly isSmokeSkipped: boolean;
}

function parseOptions(): Options {
  const { values } = parseArgs({
    options: {
      test: { type: 'boolean', default: false },
      version: { type: 'string' },
      'empty-shell': { type: 'boolean', default: false },
      out: { type: 'string', default: DEFAULT_OUT },
      'signing-config': { type: 'string', default: join(import.meta.dirname, SIGNING_CONFIG_FILE) },
      p12: { type: 'string' },
      'p12-password-file': { type: 'string' },
      'skip-smoke': { type: 'boolean', default: false },
    },
  });
  return {
    isTest: values.test,
    version: values.version,
    isEmptyShell: values['empty-shell'],
    out: resolve(values.out),
    signingConfig: resolve(values['signing-config']),
    p12: values.p12,
    p12PasswordFile: values['p12-password-file'],
    isSmokeSkipped: values['skip-smoke'],
  };
}

async function packageApp(options: Options): Promise<void> {
  const staging = join(options.out, 'staging');
  rmSync(staging, { recursive: true, force: true });
  mkdirSync(join(staging, 'app'), { recursive: true });
  step('构建页面，写出 app.json');
  const info = buildWeb(join(staging, 'resources', 'web'), options);
  step(`版本 ${info.version}，${info.identity.appName}（${info.identity.bundleId}）`);
  step('把 host 和主进程打成 JS');
  await buildHostBundle(REPOSITORY, join(staging, 'resources', 'host'), options.isEmptyShell);
  await buildMainBundle(REPOSITORY, join(staging, 'app'));
  writeAppPackage(join(staging, 'app'), info);
  step('electron-builder 出应用目录');
  const appPath = runElectronBuilder(staging, info);
  step('装内部引擎的包');
  // electron-builder 拷附加资源时会跳过 node_modules，所以出了目录以后再放进去
  deployEngineModules(staging, join(appPath, 'Contents', 'Resources', 'app', 'node_modules'));
  step('签名');
  const requirement = sign(appPath, info, options);
  step('打包检查');
  report(
    checkPackagedApp(appPath, {
      coreVersion: coreVersionOf(info.version),
      bundleId: info.identity.bundleId,
      requirement,
    }),
  );
  step('打 zip');
  const zipPath = zip(appPath, options.out, info);
  report([checkZip(zipPath)]);
  if (!options.isSmokeSkipped) {
    step('无窗口冒烟');
    await smoke(appPath, info);
  }
  const size = statSync(zipPath).size;
  const sha256 = createHash('sha256').update(readFileSync(zipPath)).digest('hex');
  console.log(
    `\n打好了：${info.version}\n  应用 ${appPath}\n  zip ${zipPath}（${(size / MEBIBYTE).toFixed(1)} MB）\n  sha256 ${sha256}`,
  );
}

try {
  await packageApp(parseOptions());
} catch (error) {
  console.error(`\n打包失败：${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = FAILED;
}
