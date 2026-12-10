import { execFile } from 'node:child_process';
import { constants, existsSync } from 'node:fs';
import { access, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import type { AppInstallBlock } from '@openatelier/protocol';
import { coreVersionOf } from '@openatelier/sdk';

/**
 * 软件更新里检查器（host）和安装（Mac 客户端的主进程、换包脚本）共用的东西（需求 0225 定，0226 用）：
 * 数据目录里的文件放哪、怎么核一个软件包、应用放的位置能不能就地换包。只用 node，不带 cordis，主进程能直接引。
 */

const run = promisify(execFile);
const APP_UPDATES_DIRECTORY = 'app-updates';
const DESIGNATED_PREFIX = 'designated => ';
const TRANSLOCATION_MARKER = '/AppTranslocation/';
/** 「上一个版本」的目录名前缀：`previous/app-<版本>`，不带 `.app`，系统就不把它当成一个应用（设计第 8.3 节）。 */
const PREVIOUS_APP_PREFIX = 'app-';
/** 换包时把更旧的「上一个」先改名成 `trash-<随机串>`，新版起好以后再删。 */
export const TRASH_PREFIX = 'trash-';

/** host 数据目录里软件更新的文件。换包脚本不自己拼名字，主进程按这里算好当参数传。 */
export interface AppUpdatePaths {
  /** `<host 数据目录>/app-updates`。 */
  readonly root: string;
  /** 下载的 zip（下的时候带 `.part`）。 */
  readonly downloads: string;
  /** 解压、核对；核过的放 `staging/<完整版本号>/<应用名>.app`。 */
  readonly staging: string;
  /** 「上一个版本」：里面只有一个 `app-<版本>`。 */
  readonly previous: string;
  /** 检查器的状态，只有检查器读写。 */
  readonly stateFile: string;
  /** 「试用中」：换包脚本挪包前一刻写，起好了删。 */
  readonly trialFile: string;
  /** 换包结果：换包脚本写，主进程下次启动读完交给 host 后删。 */
  readonly swapResultFile: string;
  stagedAppOf(version: string, appName: string): string;
  previousAppOf(version: string): string;
  /** 新版起好以后写的标记，换包脚本等它。 */
  healthyMarkerOf(version: string): string;
}

export function appUpdatePaths(home: string): AppUpdatePaths {
  const root = join(home, APP_UPDATES_DIRECTORY);
  const staging = join(root, 'staging');
  const previous = join(root, 'previous');
  return {
    root,
    downloads: join(root, 'downloads'),
    staging,
    previous,
    stateFile: join(root, 'state.json'),
    trialFile: join(root, 'trial.json'),
    swapResultFile: join(root, 'swap-result.json'),
    stagedAppOf: (version, appName) => join(staging, version, `${appName}.app`),
    previousAppOf: (version) => join(previous, `${PREVIOUS_APP_PREFIX}${version}`),
    healthyMarkerOf: (version) => join(root, `healthy-${version}`),
  };
}

/** `previous/` 里的一项是「上一个版本」时给出它的版本号，别的（比如 `.DS_Store`）是 undefined。 */
export function previousVersionOf(entryName: string): string | undefined {
  return entryName.startsWith(PREVIOUS_APP_PREFIX)
    ? entryName.slice(PREVIOUS_APP_PREFIX.length)
    : undefined;
}

/**
 * 应用认的身份（显式 DR）：包名是这个，签名证书是这一张（signing.json 的 `certificateSha1`，需求 0232：只有一张）。
 * 签名时写进应用、打包检查对照、装新包前核新包，都用这一份拼出来的，不在运行时去读运行中应用的签名
 * （读失败就会退化成谁签的都放行）。
 */
export function appRequirementOf(bundleId: string, certificateSha1: string): string {
  // codesign 打出来的指纹是小写，跟它比时一个写法
  return `identifier "${bundleId}" and certificate leaf = H"${certificateSha1.toLowerCase()}"`;
}

/** 要对照的：应用名（写原因用）、包名、完整版本号、新包要满足的身份（{@link appRequirementOf} 拼的）。 */
export interface PackageExpectation {
  readonly appName: string;
  readonly bundleId: string;
  /** 完整版本号，如 `0.3.1-beta`；Info.plist 里只有三段，核的是三段。 */
  readonly version: string;
  /** 一定要给：不核身份的包不装。 */
  readonly requirement: string;
}

const VERSION_MISMATCH = '安装包版本与发布信息不一致';

function expectedCoreVersion(version: string): string | undefined {
  try {
    return coreVersionOf(version);
  } catch {
    // 发布信息里的版本号格式不对：按版本对不上处理
    return undefined;
  }
}

export type PackageVerification =
  { readonly ok: true } | { readonly ok: false; readonly problem: string };

async function succeeds(command: string, args: readonly string[]): Promise<boolean> {
  try {
    await run(command, args);
    return true;
  } catch {
    // 命令以非 0 退出就是没过，原因由调用方按哪一步给
    return false;
  }
}

async function plistValue(plist: string, key: string): Promise<string | undefined> {
  try {
    const { stdout } = await run('plutil', ['-extract', key, 'raw', '-o', '-', plist]);
    return stdout.trim();
  } catch {
    // 没有这个键
    return undefined;
  }
}

async function infoProblem(app: string, expected: PackageExpectation): Promise<string | undefined> {
  // 直接读文件，不经过按路径缓存的读法：同一个路径换了包以后会读到旧信息（yyvpn 踩过）
  const plist = join(app, 'Contents', 'Info.plist');
  const bundleId = await plistValue(plist, 'CFBundleIdentifier');
  if (bundleId !== expected.bundleId) {
    return `安装包不是 ${expected.appName}`;
  }
  const coreVersion = expectedCoreVersion(expected.version);
  const version = await plistValue(plist, 'CFBundleShortVersionString');
  if (coreVersion === undefined || version !== coreVersion) {
    return VERSION_MISMATCH;
  }
  const executable = await plistValue(plist, 'CFBundleExecutable');
  const hasExecutable =
    executable !== undefined && existsSync(join(app, 'Contents', 'MacOS', executable));
  return hasExecutable ? undefined : '安装包下载不完整或已损坏，请重试';
}

async function signatureProblem(app: string, requirement: string): Promise<string | undefined> {
  const isIntact = await succeeds('/usr/bin/codesign', ['--verify', '--deep', '--strict', app]);
  if (!isIntact) {
    return '安装包签名校验失败';
  }
  const isSameIdentity = await succeeds('/usr/bin/codesign', [
    '--verify',
    '-R',
    `=${requirement}`,
    app,
  ]);
  return isSameIdentity ? undefined : '安装包签名校验失败：不是同一个身份签的';
}

/**
 * 核一个软件包（设计第 7.5 节第 3～5 步，照 yyvpn 的 UpdatePackage）：Info.plist 的包名、版本、主程序在不在 →
 * 系统 codesign 严格校验 → 再按运行中应用认的身份核一遍（只装同一个身份签的包）。检查器下好时核，主进程装之前再核一遍。
 * 没过给出原因（措辞照 yyvpn）。
 */
export async function verifyAppPackage(
  appPath: string,
  expected: PackageExpectation,
): Promise<PackageVerification> {
  const problem =
    (await infoProblem(appPath, expected)) ??
    (await signatureProblem(appPath, expected.requirement));
  return problem === undefined ? { ok: true } : { ok: false, problem };
}

/**
 * 一个应用签名里写的身份：`codesign -d -r-` 打的 `designated => …` 后面那段（ad-hoc 的是 `# designated => cdhash …`）。
 * 打包检查拿它对照 {@link appRequirementOf}。没签名是 undefined。
 */
export async function designatedRequirementOf(appPath: string): Promise<string | undefined> {
  try {
    const { stdout } = await run('/usr/bin/codesign', ['-d', '-r-', appPath]);
    const line = stdout
      .split('\n')
      .map((text) => text.replace(/^# /, ''))
      .find((text) => text.startsWith(DESIGNATED_PREFIX));
    return line?.slice(DESIGNATED_PREFIX.length);
  } catch {
    // 没签名：没有身份可核
    return undefined;
  }
}

async function isWritable(path: string): Promise<boolean> {
  try {
    await access(path, constants.W_OK);
    return true;
  } catch {
    // 没有写权限
    return false;
  }
}

/** 换不了包的位置：哪一种（界面按它给按钮）和给人看的那句话。 */
export interface InstallBlock {
  readonly kind: AppInstallBlock;
  readonly message: string;
}

/**
 * 应用放的位置能不能就地换包（设计第 8.1 节的前四种，照 yyvpn：装在哪就换在哪），不能就给出是哪种、原因，能是 undefined。
 * 检查器每次查之前、主进程装之前都看。「还有别的窗口」只在装的时候由换包脚本看，不在这里。
 * 换包靠同一个卷里的改名：跨卷就成了「拷一份再删」，几百兆拷到一半断电两头都不完整。
 */
export async function installBlockOf(input: {
  readonly appBundle: string;
  readonly appName: string;
  /** host 数据目录：「上一个版本」和下载都放在它下面，要跟应用在同一个卷上。 */
  readonly hostHome: string;
}): Promise<InstallBlock | undefined> {
  if (input.appBundle.includes(TRANSLOCATION_MARKER)) {
    return {
      kind: 'translocated',
      message: `先把 ${input.appName} 拖进「应用程序」文件夹再更新`,
    };
  }
  const parent = dirname(input.appBundle);
  // 把一个文件夹挪到别的父目录，除了父目录要能写，它自己也要能写（要改它的 ..）
  const canMove = (await isWritable(parent)) && (await isWritable(input.appBundle));
  if (!canMove) {
    return {
      kind: 'notWritable',
      message: '这个账号不能往「应用程序」里装，请用管理员账号更新，或者去 GitHub 手动下载',
    };
  }
  const [parentStat, homeStat] = await Promise.all([stat(parent), stat(input.hostHome)]);
  if (parentStat.dev !== homeStat.dev) {
    return { kind: 'otherVolume', message: '装在别的磁盘上的不能自动更新，请拖回「应用程序」' };
  }
  return undefined;
}
