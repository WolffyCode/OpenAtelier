/**
 * 打包检查（需求 0224）：打出来的应用包每次都核一遍，哪条不过就不交出去。本机和 CI 跑同一份。
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import {
  packagedHostScriptIn,
  packagedSeedsIn,
  resourcesOf,
} from '@openatelier/desktop/packaged-layout';
import { TEST_HOOK_VARIABLES } from '@openatelier/desktop/test-hooks';
import { REPO_PLUGINS_MARKER } from '@openatelier/host/repo-plugins';
import { designatedRequirementOf } from '@openatelier/host-core/app-update-install';
import { readSeedsIn } from '@openatelier/host-core/bundled-seeds';
import { helperAppsOf, plistValueOf } from './sign-app.ts';

/** Electron 的开关（fuses）在框架二进制里的位置：这串记号后面跟格式号、个数，再一个字节一个开关。 */
const FUSE_SENTINEL = Buffer.from('dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX');
const FUSE_HEADER_BYTES = 2;
const FUSE_ENABLED = 0x31;
const FUSE_DISABLED = 0x30;
/** 开关的顺序照 Electron 的定义（@electron/fuses 的 FuseV1Options）：0 是 RunAsNode，1 是 EnableCookieEncryption。 */
const RUN_AS_NODE_FUSE = 0;
const COOKIE_ENCRYPTION_FUSE = 1;
/** 64 MB：应用包里几万个文件，文件名列表有几兆。 */
const ZIP_LISTING_LIMIT_BYTES = 67_108_864;
const ELECTRON_FRAMEWORK = join(
  'Contents',
  'Frameworks',
  'Electron Framework.framework',
  'Electron Framework',
);

export interface PackageCheck {
  readonly item: string;
  readonly isPassed: boolean;
  readonly detail: string;
}

/** 打包检查要对照的：版本的三段、包名、应用该认的身份（ad-hoc 签的不对照身份）、是不是测试包、该用哪份图标。 */
export interface PackageExpectation {
  readonly coreVersion: string;
  readonly bundleId: string;
  readonly requirement: string | undefined;
  /** app.json 里的 `hasTestHooks`。 */
  readonly hasTestHooks: boolean;
  /** 这个通道的 .icns（apps/desktop/src/app-icons.ts）。 */
  readonly iconFile: string;
  /** 带种子（需求 0268）时核种子清单签名的公钥（`app.json` 的那一把）；`--without-seeds` 打的是 undefined。 */
  readonly seeds: { readonly publicKey: string } | undefined;
}

/**
 * 读 Electron 框架里的开关：每个开关是开（true）、关（false），被拿掉的是 undefined。
 * @throws 找不到开关的记号时（不是 Electron 的框架，或者 Electron 改了格式）
 */
export function readFuses(frameworkBinary: Buffer): (boolean | undefined)[] {
  const start = frameworkBinary.indexOf(FUSE_SENTINEL);
  if (start < 0) {
    throw new Error('Electron 框架里找不到开关的记号');
  }
  const lengthOffset = start + FUSE_SENTINEL.length + 1;
  const count = frameworkBinary.readUInt8(lengthOffset);
  const first = start + FUSE_SENTINEL.length + FUSE_HEADER_BYTES;
  return [...frameworkBinary.subarray(first, first + count)].map((state) => {
    if (state === FUSE_ENABLED) {
      return true;
    }
    return state === FUSE_DISABLED ? false : undefined;
  });
}

function plistChecks(appPath: string, expected: PackageExpectation): PackageCheck[] {
  const plist = join(appPath, 'Contents', 'Info.plist');
  const shortVersion = plistValueOf(plist, 'CFBundleShortVersionString');
  const bundleVersion = plistValueOf(plist, 'CFBundleVersion');
  const bundleId = plistValueOf(plist, 'CFBundleIdentifier');
  const helpersWithoutExecutable = helperAppsOf(appPath).filter(
    (helper) =>
      plistValueOf(join(helper, 'Contents', 'Info.plist'), 'CFBundleExecutable') === undefined,
  );
  return [
    {
      item: 'Info.plist 的两个版本号都是三段，跟 app.json 一样',
      isPassed: shortVersion === expected.coreVersion && bundleVersion === expected.coreVersion,
      detail: `CFBundleShortVersionString ${shortVersion ?? '没有'}，CFBundleVersion ${bundleVersion ?? '没有'}，应该是 ${expected.coreVersion}`,
    },
    {
      item: 'Info.plist 的包名跟 app.json 一样',
      isPassed: bundleId === expected.bundleId,
      detail: `${bundleId ?? '没有'}，应该是 ${expected.bundleId}`,
    },
    {
      item: '每个 Helper.app 都写了 CFBundleExecutable',
      isPassed: helpersWithoutExecutable.length === 0,
      detail: helpersWithoutExecutable.join('、'),
    },
  ];
}

const ICON_ITEM = 'Info.plist 指到的软件图标在包里，是这个通道的那份';
const ICNS_EXTENSION = '.icns';

/**
 * 软件图标（需求 0234）：`CFBundleIconFile` 指到 Resources 里的 .icns，跟这个通道该用的那份一字节不差。没写、指到的
 * 文件不在，程序坞里就是 Electron 的默认图标；挑错了通道，几个通道同时装着时就分不出来。
 */
export function iconCheckOf(appPath: string, expectedIcon: string): PackageCheck {
  const iconName = plistValueOf(join(appPath, 'Contents', 'Info.plist'), 'CFBundleIconFile');
  if (iconName === undefined) {
    return { item: ICON_ITEM, isPassed: false, detail: 'Info.plist 没写 CFBundleIconFile' };
  }
  // 系统只在 Resources 下按文件名找，不认子目录
  if (basename(iconName) !== iconName) {
    return { item: ICON_ITEM, isPassed: false, detail: `CFBundleIconFile 不是文件名：${iconName}` };
  }
  // 苹果允许不写扩展名，系统会补 .icns
  const fileName = extname(iconName) === '' ? `${iconName}${ICNS_EXTENSION}` : iconName;
  const packagedIcon = join(resourcesOf(appPath), fileName);
  if (!existsSync(packagedIcon)) {
    return { item: ICON_ITEM, isPassed: false, detail: `Resources 下没有 ${fileName}` };
  }
  const isSameIcon = readFileSync(packagedIcon).equals(readFileSync(expectedIcon));
  return {
    item: ICON_ITEM,
    isPassed: isSameIcon,
    detail: isSameIcon ? fileName : `${fileName} 跟 ${expectedIcon} 不一样`,
  };
}

function fuseChecks(appPath: string): PackageCheck[] {
  const fuses = readFuses(readFileSync(join(appPath, ELECTRON_FRAMEWORK)));
  return [
    {
      // Mac 客户端靠 ELECTRON_RUN_AS_NODE 用同一个程序起 host（apps/desktop/src/main.ts），这个开关一关，打包后 host 就起不来
      item: 'Electron 开关 runAsNode 开着',
      isPassed: fuses[RUN_AS_NODE_FUSE] === true,
      detail: String(fuses[RUN_AS_NODE_FUSE]),
    },
    {
      // 开了 Electron 会往钥匙串里建条目；没有苹果开发者身份，每次更新都会弹框要密码（docs/releasing.md）
      item: 'Electron 开关 cookieEncryption 关着',
      isPassed: fuses[COOKIE_ENCRYPTION_FUSE] === false,
      detail: String(fuses[COOKIE_ENCRYPTION_FUSE]),
    },
  ];
}

async function signatureChecks(
  appPath: string,
  expected: PackageExpectation,
): Promise<PackageCheck[]> {
  const verify = spawnSync('/usr/bin/codesign', ['--verify', '--strict', '--deep', appPath], {
    encoding: 'utf8',
  });
  const designated = (await designatedRequirementOf(appPath)) ?? '读不出';
  const requirementCheck: PackageCheck =
    expected.requirement === undefined
      ? { item: '签名身份（ad-hoc，只能自己试用）', isPassed: true, detail: designated }
      : {
          item: '签名里认的身份是「包名 + signing.json 里那张证书」',
          isPassed: designated === expected.requirement,
          detail: `签名里是 ${designated}，应该是 ${expected.requirement}`,
        };
  return [
    { item: 'codesign 严格校验过', isPassed: verify.status === 0, detail: verify.stderr.trim() },
    requirementCheck,
  ];
}

/**
 * 主进程的测试开关（需求 0226）：正式包里一个变量名都不能有，测试包里都要在（不然测试包的端到端测不了）。
 * 主进程打在 app.asar 里，asar 不压缩，直接在字节里找。
 */
export function testHookCheckOf(appAsar: Buffer, hasTestHooks: boolean): PackageCheck {
  const names = Object.values(TEST_HOOK_VARIABLES);
  const present = names.filter((name) => appAsar.includes(name));
  if (hasTestHooks) {
    return {
      item: '测试包的主进程带着测试开关',
      isPassed: present.length === names.length,
      detail: `有 ${present.join('、')}`,
    };
  }
  return {
    item: '正式包的主进程里没有测试开关',
    isPassed: present.length === 0,
    detail: present.join('、'),
  };
}

/**
 * host 不读任何测试开关：测试用的更新地址也由主进程写进交给它的更新上下文（需求 0225）。所以不管正式包还是测试包，
 * host.js 里都不该有这几个变量名；有了就是谁又让 host 从环境里读测试变量了。
 */
export function hostTestHookCheckOf(hostScript: Buffer): PackageCheck {
  const present = Object.values(TEST_HOOK_VARIABLES).filter((name) => hostScript.includes(name));
  return {
    item: 'host 里没有测试开关',
    isPassed: present.length === 0,
    detail: present.join('、'),
  };
}

/**
 * 仓库插件这条路（需求 0242，设计第 12 节）：它免签名就能当系统插件，所以正式包、测试包的 host.js 里都不能有；只有开发入口
 * import 它，打包入口不 import。在打好的 host.js 里找它独有的记号。
 */
export function repoPluginsCheckOf(hostScript: Buffer): PackageCheck {
  return {
    item: 'host 里没有仓库插件这条路',
    isPassed: !hostScript.includes(REPO_PLUGINS_MARKER),
    detail: `找到了 ${REPO_PLUGINS_MARKER}`,
  };
}

const SEEDS_ITEM =
  '带的插件包：种子清单用 app.json 的清单公钥核得过（跟 host 一份核法），列的包都在';

/**
 * 安装包带的插件包（需求 0268）：带种子的，`Resources/app/plugins/` 照 host 的核法读得出、列的包都在；`--without-seeds`
 * 打的，这个目录不在（空壳版）。
 */
export async function seedsCheckOf(
  appPath: string,
  seeds: PackageExpectation['seeds'],
): Promise<PackageCheck> {
  const directory = packagedSeedsIn(resourcesOf(appPath));
  if (seeds === undefined) {
    return {
      item: '不带插件包的包里没有 Resources/app/plugins/',
      isPassed: !existsSync(directory),
      detail: directory,
    };
  }
  const reading = await readSeedsIn({ directory, publicKey: seeds.publicKey });
  if (!reading.ok) {
    return { item: SEEDS_ITEM, isPassed: false, detail: reading.problem };
  }
  const missing = reading.seeds.plugins
    .map(({ file }) => file.name)
    .filter((name) => !existsSync(join(directory, name)));
  const ids = reading.seeds.plugins.map(({ id, version }) => `${id} ${version}`);
  return {
    item: SEEDS_ITEM,
    isPassed: missing.length === 0,
    detail:
      missing.length === 0 ? `带了 ${ids.join('、') || '0 个'}` : `少了 ${missing.join('、')}`,
  };
}

/** 核打好、签好的应用包。 */
export async function checkPackagedApp(
  appPath: string,
  expected: PackageExpectation,
): Promise<PackageCheck[]> {
  const hostScript = readFileSync(packagedHostScriptIn(resourcesOf(appPath)));
  return [
    ...plistChecks(appPath, expected),
    iconCheckOf(appPath, expected.iconFile),
    ...fuseChecks(appPath),
    ...(await signatureChecks(appPath, expected)),
    testHookCheckOf(
      readFileSync(join(appPath, 'Contents', 'Resources', 'app.asar')),
      expected.hasTestHooks,
    ),
    hostTestHookCheckOf(hostScript),
    repoPluginsCheckOf(hostScript),
    await seedsCheckOf(appPath, expected.seeds),
  ];
}

/** 核 zip：没有 `__MACOSX`（构建机上的扩展属性），解开的人拿到的跟签名时一模一样。 */
export function checkZip(zipPath: string): PackageCheck {
  const entries = execFileSync('/usr/bin/zipinfo', ['-1', zipPath], {
    encoding: 'utf8',
    maxBuffer: ZIP_LISTING_LIMIT_BYTES,
  }).split('\n');
  const resourceForks = entries.filter((entry) => entry.startsWith('__MACOSX/'));
  return {
    item: 'zip 里没有 __MACOSX',
    isPassed: resourceForks.length === 0,
    detail: `${String(resourceForks.length)} 条`,
  };
}
