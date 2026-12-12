/**
 * `pnpm package:app`：打 Mac 版（需求 0224）。本机和 CI 跑同一条命令：
 * 构建页面（写出 app.json）→ 把 host 和主进程打成 JS → electron-builder 只出目录、不签 → 签名 →
 * 打包检查 → zip（不带扩展属性）→ 无窗口冒烟（没过就删掉 zip）→ 打印版本、大小、sha256。
 *
 * 签名：环境变量 `OA_MAC_SIGNING_P12`（base64）和 `OA_MAC_SIGNING_P12_PASSWORD`（发布流水线从 GitHub 的机密拿；正式的
 * 私钥只在那里），或者 `--p12`、`--p12-password-file`（本机用现生成的测试证书时，两个一起给，配 `--signing-config`）；
 * 应用认的证书读 signing.json。都没有时只有 alpha 包能 ad-hoc 签（警告），beta、release 直接失败。
 * 选项：`--test`（测试包：认测试用的环境变量）、`--version <完整版本号>`（测试包指定版本）、
 * `--out <目录>`（默认 dist/app）、`--signing-config <文件>`、`--skip-smoke`、
 * `--result <文件>`（打完把版本、zip 的大小和 sha256 等写成一行 JSON，发布流水线读它，格式在 package-result.ts）。
 * 安装包带的插件包（需求 0268）二选一、不默认：`--seeds <目录>`（流水线 `seeds` 作业交来的，核过拷进
 * `Resources/app/plugins/`）或 `--without-seeds`（空壳版：本机打的、测试包），都没给就报错，免得正式包漏带种子也照样打出来。
 * ad-hoc 签的包没有清单公钥，host 核不了种子，只能 `--without-seeds`。
 */
import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { basename, dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { PluginApiRange } from '@openatelier/protocol';
import { coreVersionOf } from '@openatelier/sdk';
import { releaseIconOf } from '@openatelier/desktop/app-icons';
import { buildHostBundle, buildMainBundle, MAIN_BUNDLE_FILE } from './bundles.ts';
import {
  APP_INFO_FILE,
  type AppBuildInfo,
  parseAppBuildInfo,
  RELEASE_KEYS_VARIABLE,
  type ReleaseKeys,
} from '@openatelier/web/desktop-bridge';
import { stageSeeds } from './app-seeds.ts';
import { checkPackagedApp, checkZip, type PackageCheck } from './package-checks.ts';
import { appRequirementOf } from '@openatelier/host-core/app-update-install';
import { jsonFileBytes } from './json-file.ts';
import { writePackageResult } from './package-result.ts';
import { signApp, type SigningIdentity } from './sign-app.ts';
import { readSigningConfig, SIGNING_CONFIG_FILE } from './signing-keys.ts';

const REPOSITORY = resolve(import.meta.dirname, '..', '..');
const DEFAULT_OUT = join(REPOSITORY, 'dist', 'app');
// 换包脚本（需求 0226）：放在应用包的 Resources/update/ 下，跟 apps/desktop/src/packaged-layout.ts 的 swapScriptIn 一致
const UPDATE_SCRIPTS = join(REPOSITORY, 'apps', 'desktop', 'update');
const ARCHITECTURE = 'arm64';
/** 软件条目 `files` 里这个包的键。 */
const PLATFORM = `darwin-${ARCHITECTURE}`;
const MINIMUM_SYSTEM_VERSION = '13.0';
const PRIVATE_FILE_MODE = 0o600;
const SMOKE_TIMEOUT_MS = 90_000;
const SMOKE_POLL_MS = 500;
const QUIT_TIMEOUT_MS = 30_000;
/** 主进程退出后，host 和引擎跟着退要一点时间。 */
const LEFTOVER_TIMEOUT_MS = 10_000;
const MEBIBYTE = 1_048_576;
const FAILED = 1;
/** host 日志里插件起不来的那一行（host-core 的插件服务写的）。 */
const PLUGIN_FAILURE_MARKER = '次失败';
// 文稿、桌面、下载这几个文件夹第一次读时系统会问，问的时候显示这几句
const FOLDER_USAGE = {
  NSDocumentsFolderUsageDescription: 'OpenAtelier 要读写你在画布上打开的「文稿」里的文件。',
  NSDesktopFolderUsageDescription: 'OpenAtelier 要读写你在画布上打开的「桌面」上的文件。',
  NSDownloadsFolderUsageDescription: 'OpenAtelier 要读写你在画布上打开的「下载」里的文件。',
};

function run(command: string, args: readonly string[], env: NodeJS.ProcessEnv = process.env): void {
  execFileSync(command, args, { cwd: REPOSITORY, stdio: 'inherit', env });
}

function step(message: string): void {
  console.log(`\n▶ ${message}`);
}

/**
 * 页面构建写进 app.json 的发版钥匙：给了签名证书就从 signing.json 读（测试包用 `--signing-config` 给测试钥匙），
 * 签名和软件自己更新都以 app.json 里这一份为准；ad-hoc 签的 alpha 包没有，不查更新。
 */
function releaseKeysOf(options: Options): ReleaseKeys | null {
  const hasCertificate = options.p12 !== undefined || process.env.OA_MAC_SIGNING_P12 !== undefined;
  if (!hasCertificate) {
    return null;
  }
  const { certificateSha1, indexPublicKey } = readSigningConfig(options.signingConfig);
  return { certificateSha1, indexPublicKey };
}

/** 这次刚构建的 app.json：只为读旧包才让 hostPluginApi 可缺（desktop-bridge.ts），这次构建的一定有。 */
type BuiltAppInfo = AppBuildInfo & { readonly hostPluginApi: PluginApiRange };

/** @throws 构建失败、app.json 不对、没写 hostPluginApi 时 */
function buildWeb(webDirectory: string, options: Options): BuiltAppInfo {
  const releaseKeys = releaseKeysOf(options);
  const env = {
    ...process.env,
    ...(releaseKeys === null ? {} : { [RELEASE_KEYS_VARIABLE]: JSON.stringify(releaseKeys) }),
    ...(options.version === undefined ? {} : { OPENATELIER_APP_VERSION: options.version }),
    ...(options.isTest ? { OPENATELIER_TEST_HOOKS: '1' } : {}),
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
  const info = parseAppBuildInfo(readFileSync(join(webDirectory, APP_INFO_FILE), 'utf8'));
  const { hostPluginApi } = info;
  if (hostPluginApi === undefined) {
    throw new Error(`${APP_INFO_FILE} 里没有 hostPluginApi：构建出了错`);
  }
  return { ...info, hostPluginApi };
}

function writeAppPackage(appDirectory: string, info: AppBuildInfo): void {
  const appPackage = {
    name: 'openatelier',
    productName: info.identity.appName,
    version: coreVersionOf(info.version),
    private: true,
    type: 'module',
    main: MAIN_BUNDLE_FILE,
  };
  writeFileSync(join(appDirectory, 'package.json'), jsonFileBytes(appPackage));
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

/**
 * 仓库里装好的 Electron 的 dist 目录。electron 包的安装脚本没放行（pnpm-workspace.yaml 的 allowBuilds），二进制是第一次
 * `require('electron')` 时才下载的；CI 的新机器上还没下过，所以先 require 一次。
 * @throws 下载失败时
 */
function electronDistDirectory(): string {
  const desktopRequire = createRequire(join(REPOSITORY, 'apps/desktop/package.json'));
  const executable: unknown = desktopRequire('electron');
  if (typeof executable !== 'string' || !existsSync(executable)) {
    throw new Error('Electron 的二进制没装上');
  }
  return join(dirname(desktopRequire.resolve('electron')), 'dist');
}

/** electron-builder 只出目录、不签名（签名我们自己做），用仓库里装好的 Electron，不另外下载。 */
function runElectronBuilder(staging: string, info: AppBuildInfo): string {
  const coreVersion = coreVersionOf(info.version);
  const output = join(staging, 'builder');
  const config = {
    appId: info.identity.bundleId,
    productName: info.identity.appName,
    electronVersion: electronVersion(),
    electronDist: electronDistDirectory(),
    directories: { output, app: join(staging, 'app') },
    asar: true,
    npmRebuild: false,
    publish: null,
    extraResources: [
      { from: join(staging, 'resources'), to: 'app' },
      { from: UPDATE_SCRIPTS, to: 'update' },
    ],
    mac: {
      target: 'dir',
      identity: null,
      category: 'public.app-category.developer-tools',
      // 每个通道一份，底部色带区分（正式版不带）：几个通道会同时装在一台电脑上
      icon: releaseIconOf(info.channel),
      minimumSystemVersion: MINIMUM_SYSTEM_VERSION,
      // 苹果要的版本号最多三个用点隔开的整数；不写的话会拿 package.json 的版本原样填
      bundleShortVersion: coreVersion,
      bundleVersion: coreVersion,
      extendInfo: FOLDER_USAGE,
    },
  };
  const configFile = join(staging, 'electron-builder.json');
  writeFileSync(configFile, jsonFileBytes(config));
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

/** p12 和口令文件的路径。 */
interface P12Files {
  readonly p12File: string;
  readonly p12PasswordFile: string;
}

/**
 * 拿 p12：命令行给的直接用；环境变量（CI）给的写进临时目录，权限 600，用完删。都没有是 undefined（ad-hoc）。
 * @throws 环境变量给了 p12 却没给口令时
 */
function p12FilesOf(options: Options, workDirectory: string): P12Files | undefined {
  const fromEnvironment = process.env.OA_MAC_SIGNING_P12;
  if (fromEnvironment === undefined) {
    return options.p12;
  }
  const password = process.env.OA_MAC_SIGNING_P12_PASSWORD;
  if (password === undefined) {
    throw new Error('给了 OA_MAC_SIGNING_P12，没给 OA_MAC_SIGNING_P12_PASSWORD');
  }
  const p12File = join(workDirectory, 'signing.p12');
  const p12PasswordFile = join(workDirectory, 'p12-password.txt');
  writeFileSync(p12File, Buffer.from(fromEnvironment, 'base64'), { mode: PRIVATE_FILE_MODE });
  writeFileSync(p12PasswordFile, password, { mode: PRIVATE_FILE_MODE });
  return { p12File, p12PasswordFile };
}

/**
 * 正式签名要的东西：p12 加上应用要认的那张证书（app.json 里的发版钥匙，构建页面时从 signing.json 抄的）。
 * 没有 p12 是 undefined（ad-hoc）。
 */
function signingIdentityOf(
  options: Options,
  workDirectory: string,
  releaseKeys: ReleaseKeys | null,
): SigningIdentity | undefined {
  const p12Files = p12FilesOf(options, workDirectory);
  if (p12Files === undefined) {
    return undefined;
  }
  if (releaseKeys === null) {
    throw new Error('给了签名证书，app.json 里却没有发版钥匙');
  }
  return { ...p12Files, certificateSha1: releaseKeys.certificateSha1 };
}

function sign(appPath: string, info: AppBuildInfo, options: Options): string | undefined {
  const workDirectory = mkdtempSync(join(tmpdir(), 'openatelier-signing-'));
  try {
    const identity = signingIdentityOf(options, workDirectory, info.releaseKeys);
    signApp(appPath, { channel: info.channel, identity });
    if (identity === undefined) {
      console.warn('没给签名证书：ad-hoc 签的 alpha 包。更新不了、授权每次重来，只能自己试用');
    }
    return identity === undefined
      ? undefined
      : appRequirementOf(info.identity.bundleId, identity.certificateSha1);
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
  let lock: unknown;
  try {
    lock = JSON.parse(readFileSync(lockFile, 'utf8'));
  } catch {
    // host 刚建了锁文件还没写完：当还没起好，下一轮再读
    return undefined;
  }
  const port: unknown = Reflect.get(Object(lock), 'port');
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

/** 这台机器上从这个应用包里起的进程（主进程、Helper、host、引擎都是包里的程序）：只认得出自己打的这个包。 */
function processesUnder(appPath: string): number[] {
  const marker = `${appPath}/Contents/`;
  return execFileSync('/bin/ps', ['-axo', 'pid=,command='], { encoding: 'utf8' })
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.includes(marker))
    .map((line) => Number.parseInt(line, 10))
    .filter((pid) => Number.isSafeInteger(pid) && pid !== process.pid);
}

async function hasExitedWithin(exited: Promise<void>, timeoutMs: number): Promise<boolean> {
  return Promise.race([exited.then(() => true), sleep(timeoutMs).then(() => false)]);
}

/**
 * 让应用退出，确认它拉起的 host 和引擎都跟着停了：主进程到时不退就强杀；之后还留着的进程强杀掉，并报出来。
 * 返回没停干净的原因，停干净了是 undefined。
 */
async function quitApp(
  app: ChildProcess,
  exited: Promise<void>,
  appPath: string,
): Promise<string | undefined> {
  const problems: string[] = [];
  app.kill('SIGTERM');
  if (!(await hasExitedWithin(exited, QUIT_TIMEOUT_MS))) {
    problems.push(`应用 ${String(QUIT_TIMEOUT_MS)} 毫秒内没退出，已强制结束`);
    app.kill('SIGKILL');
    await exited;
  }
  const deadline = Date.now() + LEFTOVER_TIMEOUT_MS;
  let leftovers = processesUnder(appPath);
  while (leftovers.length > 0 && Date.now() < deadline) {
    await sleep(SMOKE_POLL_MS);
    leftovers = processesUnder(appPath);
  }
  if (leftovers.length > 0) {
    leftovers.forEach((pid) => process.kill(pid, 'SIGKILL'));
    problems.push(
      `应用退出后还留着进程 ${leftovers.join('、')}（host 或引擎没跟着停），已强制结束`,
    );
  }
  return problems.length === 0 ? undefined : problems.join('；');
}

/** 等主进程拉起 host（host 写下锁文件）。 */
async function waitForHost(app: ChildProcess, home: string): Promise<void> {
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
}

/**
 * 无窗口冒烟：用临时数据目录打开打好的应用（窗口不显示、不进程序坞），等主进程拉起 host、插件都装上，再让它退出，
 * 并确认包里起的进程都停了。
 * @throws 时限内没起好、有插件起不来、退出时没停干净
 */
async function smoke(appPath: string, info: AppBuildInfo): Promise<void> {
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
  let startProblem: string | undefined;
  try {
    await waitForHost(app, home);
  } catch (error) {
    // 先记下，退出、清理完再跟退出时的问题一起报
    startProblem = error instanceof Error ? error.message : String(error);
  }
  const quitProblem = await quitApp(app, exited, appPath);
  // 只是冒烟用的临时数据目录，不进废纸篓
  rmSync(home, { recursive: true, force: true });
  const problems = [startProblem, quitProblem].filter((problem) => problem !== undefined);
  if (problems.length > 0) {
    throw new Error(problems.join('\n'));
  }
}

function zip(appPath: string, out: string, info: AppBuildInfo): string {
  const zipPath = join(out, `OpenAtelier-${info.version}-${PLATFORM}.zip`);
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
  readonly out: string;
  readonly signingConfig: string;
  /** 命令行给的 p12（本机的测试证书）；发布流水线用环境变量，这里是 undefined。 */
  readonly p12: P12Files | undefined;
  readonly isSmokeSkipped: boolean;
  /** 打完把结果写到这里（发布流水线用）；不给就只打印。 */
  readonly result: string | undefined;
  /** 种子目录（`--seeds`）；`--without-seeds` 时是 undefined。 */
  readonly seeds: string | undefined;
}

/**
 * `--seeds <目录>` 和 `--without-seeds` 二选一。
 * @throws 都没给、都给了时
 */
function seedsOptionOf(seeds: string | undefined, isWithoutSeeds: boolean): string | undefined {
  if ((seeds === undefined) === !isWithoutSeeds) {
    throw new Error('--seeds <目录> 和 --without-seeds 要给一个，只给一个');
  }
  return seeds === undefined ? undefined : resolve(seeds);
}

function parseOptions(): Options {
  const { values } = parseArgs({
    options: {
      test: { type: 'boolean', default: false },
      version: { type: 'string' },
      out: { type: 'string', default: DEFAULT_OUT },
      'signing-config': { type: 'string', default: join(import.meta.dirname, SIGNING_CONFIG_FILE) },
      p12: { type: 'string' },
      'p12-password-file': { type: 'string' },
      'skip-smoke': { type: 'boolean', default: false },
      result: { type: 'string' },
      seeds: { type: 'string' },
      'without-seeds': { type: 'boolean', default: false },
    },
  });
  const p12File = values.p12;
  const p12PasswordFile = values['p12-password-file'];
  if ((p12File === undefined) !== (p12PasswordFile === undefined)) {
    throw new Error('--p12 和 --p12-password-file 要一起给');
  }
  return {
    isTest: values.test,
    version: values.version,
    out: resolve(values.out),
    signingConfig: resolve(values['signing-config']),
    p12:
      p12File === undefined || p12PasswordFile === undefined
        ? undefined
        : { p12File: resolve(p12File), p12PasswordFile: resolve(p12PasswordFile) },
    isSmokeSkipped: values['skip-smoke'],
    result: values.result === undefined ? undefined : resolve(values.result),
    seeds: seedsOptionOf(values.seeds, values['without-seeds']),
  };
}

/**
 * 带种子时核过、拷进 `resources/plugins/`（electron-builder 再放到 `Resources/app/plugins/`），回核种子签名用的公钥。
 * @throws ad-hoc 签的包（`app.json` 没有清单公钥）还给了种子、种子核不过时
 */
function stageSeedsFor(
  resources: string,
  info: AppBuildInfo,
  seeds: string | undefined,
): { readonly publicKey: string } | undefined {
  if (seeds === undefined) {
    return undefined;
  }
  if (info.releaseKeys === null) {
    throw new Error('ad-hoc 签的包没有清单公钥，host 核不了种子：要用 --without-seeds');
  }
  const staged = stageSeeds({
    from: seeds,
    to: join(resources, 'plugins'),
    appVersion: info.version,
  });
  const ids = staged.plugins.map(({ id, version }) => `${id} ${version}`);
  step(
    `带上 ${String(staged.plugins.length)} 个插件包${ids.length > 0 ? `：${ids.join('、')}` : ''}`,
  );
  return { publicKey: info.releaseKeys.indexPublicKey };
}

async function packageApp(options: Options): Promise<void> {
  const staging = join(options.out, 'staging');
  rmSync(staging, { recursive: true, force: true });
  mkdirSync(join(staging, 'app'), { recursive: true });
  step('构建页面，写出 app.json');
  const info = buildWeb(join(staging, 'resources', 'web'), options);
  step(`版本 ${info.version}，${info.identity.appName}（${info.identity.bundleId}）`);
  const seeds = stageSeedsFor(join(staging, 'resources'), info, options.seeds);
  step('把 host 和主进程打成 JS');
  await buildHostBundle(REPOSITORY, join(staging, 'resources', 'host'));
  await buildMainBundle(REPOSITORY, join(staging, 'app'), info.hasTestHooks);
  writeAppPackage(join(staging, 'app'), info);
  step('electron-builder 出应用目录');
  const appPath = runElectronBuilder(staging, info);
  step('签名');
  const requirement = sign(appPath, info, options);
  step('打包检查');
  report(
    await checkPackagedApp(appPath, {
      coreVersion: coreVersionOf(info.version),
      bundleId: info.identity.bundleId,
      requirement,
      hasTestHooks: info.hasTestHooks,
      iconFile: releaseIconOf(info.channel),
      seeds,
    }),
  );
  step('打 zip');
  const zipPath = zip(appPath, options.out, info);
  report([checkZip(zipPath)]);
  if (!options.isSmokeSkipped) {
    step('无窗口冒烟');
    try {
      await smoke(appPath, info);
    } catch (error) {
      // 冒烟没过的包不能留着被当成打好了拿去用；应用目录留着查原因
      rmSync(zipPath, { force: true });
      throw error;
    }
  }
  const size = statSync(zipPath).size;
  const sha256 = createHash('sha256').update(readFileSync(zipPath)).digest('hex');
  console.log(
    `\n打好了：${info.version}\n  应用 ${appPath}\n  zip ${zipPath}（${(size / MEBIBYTE).toFixed(1)} MB）\n  sha256 ${sha256}`,
  );
  if (options.result !== undefined) {
    writePackageResult(options.result, {
      version: info.version,
      commit: info.commit,
      platform: PLATFORM,
      minimumOS: MINIMUM_SYSTEM_VERSION,
      pluginApi: info.pluginApi,
      hostPluginApi: info.hostPluginApi,
      dataFormats: info.dataFormats,
      zip: { path: zipPath, name: basename(zipPath), size, sha256 },
    });
  }
}

try {
  await packageApp(parseOptions());
} catch (error) {
  console.error(`\n打包失败：${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = FAILED;
}
