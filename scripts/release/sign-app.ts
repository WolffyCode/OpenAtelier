/**
 * 给打好的应用签名（需求 0224）：用固定的自签名证书签，应用认的身份写成「现用证书或备用证书」，
 * 现用的出事时用备用的签下一版，旧版更新器和系统记的授权都照样认（docs/releasing.md）。
 * 没给证书就 ad-hoc 签，只能本机的 alpha 包自己试用：每一版身份都不一样，更新时核不过、授权每次重来。
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import type { ReleaseChannel } from '@openatelier/sdk';
import { ensureRcodesign } from './rcodesign.ts';

const HELPER_SUFFIX = '.app';
const FRAMEWORKS = join('Contents', 'Frameworks');
const DESIGNATED_PREFIX = 'designated => ';

/** 正式签名要的东西：p12 和口令文件，以及应用要认的两张证书的 SHA-1（现用、备用）。 */
export interface SigningIdentity {
  readonly p12File: string;
  readonly p12PasswordFile: string;
  readonly certificateSha1s: readonly string[];
}

/** 应用认的身份：包名是这个，签名证书是现用或备用中的一张。 */
export function appRequirementOf(bundleId: string, certificateSha1s: readonly string[]): string {
  // codesign 打出来的指纹是小写，跟它比时一个写法
  const leaves = certificateSha1s
    .map((sha1) => `certificate leaf = H"${sha1.toLowerCase()}"`)
    .join(' or ');
  return `identifier "${bundleId}" and (${leaves})`;
}

export function plistValueOf(plist: string, key: string): string | undefined {
  try {
    return execFileSync('plutil', ['-extract', key, 'raw', '-o', '-', plist], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    // plutil 找不到这个键时退出码非 0：就是没有
    return undefined;
  }
}

/** 应用里的各个 Helper.app。 */
export function helperAppsOf(appPath: string): string[] {
  const frameworks = join(appPath, FRAMEWORKS);
  return readdirSync(frameworks)
    .filter((name) => name.endsWith(HELPER_SUFFIX))
    .map((name) => join(frameworks, name));
}

/**
 * Electron 官方包里的 Helper.app 没写 `CFBundleExecutable`：系统和 Apple 的 codesign 按目录名推，rcodesign 不推，
 * 外层签名就漏封了 Helper，严格校验报「a sealed resource is missing or invalid」。签名前补上，返回补了哪几个。
 */
export function fillHelperExecutables(appPath: string): string[] {
  const filled: string[] = [];
  for (const helper of helperAppsOf(appPath)) {
    const plist = join(helper, 'Contents', 'Info.plist');
    if (plistValueOf(plist, 'CFBundleExecutable') === undefined) {
      execFileSync('plutil', [
        '-insert',
        'CFBundleExecutable',
        '-string',
        basename(helper, HELPER_SUFFIX),
        plist,
      ]);
      filled.push(basename(helper));
    }
  }
  return filled;
}

function signWithIdentity(rcodesign: string, appPath: string, identity: SigningIdentity): void {
  const bundleId =
    plistValueOf(join(appPath, 'Contents', 'Info.plist'), 'CFBundleIdentifier') ?? '';
  const executable =
    plistValueOf(join(appPath, 'Contents', 'Info.plist'), 'CFBundleExecutable') ?? '';
  const workDirectory = mkdtempSync(join(tmpdir(), 'openatelier-sign-'));
  try {
    const requirementFile = join(workDirectory, 'designated.bin');
    // rcodesign 只认编译好的要求，用系统的 csreq 编；只给主程序：Helper 各有各的身份，套上就核不过自己了
    execFileSync('/usr/bin/csreq', [
      '-r',
      `=${appRequirementOf(bundleId, identity.certificateSha1s)}`,
      '-b',
      requirementFile,
    ]);
    execFileSync(
      rcodesign,
      [
        'sign',
        '--p12-file',
        identity.p12File,
        '--p12-password-file',
        identity.p12PasswordFile,
        // 自签名证书拿不到苹果的时间戳
        '--timestamp-url',
        'none',
        '--code-requirements-file',
        `${join('Contents', 'MacOS', executable)}:${requirementFile}`,
        appPath,
      ],
      { stdio: ['ignore', 'pipe', 'pipe'] },
    );
  } finally {
    // 编出来的要求文件，不进废纸篓
    rmSync(workDirectory, { recursive: true, force: true });
  }
}

/** 怎么签：哪个通道的包，用哪套证书（没有就是 ad-hoc）。 */
export interface Signing {
  readonly channel: ReleaseChannel;
  readonly identity: SigningIdentity | undefined;
}

/**
 * 签名并自检：Apple 的 codesign 严格校验要过；正式签名的还要按应用认的身份核一遍。
 * 发给用户的通道（beta、release）不许 ad-hoc：那样的包装上以后自己更新核不过，所以在签之前就拒绝。
 * @throws beta、release 没给证书，签名失败、校验不过时
 */
export function signApp(appPath: string, signing: Signing): void {
  const { channel, identity } = signing;
  if (identity === undefined && channel !== 'alpha') {
    throw new Error(
      `${channel} 的包要用正式证书签：给 OA_MAC_SIGNING_P12 和 OA_MAC_SIGNING_P12_PASSWORD，或者 --p12 和 --p12-password-file；ad-hoc 只给本机的 alpha 包`,
    );
  }
  const rcodesign = ensureRcodesign();
  fillHelperExecutables(appPath);
  if (identity === undefined) {
    execFileSync(rcodesign, ['sign', appPath], { stdio: ['ignore', 'pipe', 'pipe'] });
  } else {
    signWithIdentity(rcodesign, appPath, identity);
  }
  execFileSync('/usr/bin/codesign', ['--verify', '--strict', '--deep', appPath], { stdio: 'pipe' });
}

/**
 * 应用签名里写的「认哪个身份」：`codesign -d -r-` 打的 `designated => …` 后面那段。ad-hoc 签的没有显式写，
 * codesign 打的是推出来的 `# designated => cdhash …`，也认。
 */
export function designatedRequirementOf(appPath: string): string {
  const output = execFileSync('/usr/bin/codesign', ['-d', '-r-', appPath], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  const line = output
    .split('\n')
    .map((text) => text.replace(/^# /, ''))
    .find((text) => text.startsWith(DESIGNATED_PREFIX));
  return line?.slice(DESIGNATED_PREFIX.length) ?? '';
}
