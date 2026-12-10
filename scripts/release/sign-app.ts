/**
 * 给打好的应用签名（需求 0224）：用固定的自签名证书签，应用认的身份写成「包名 + 这张证书」（需求 0232：只有一张，
 * 不要备用）。旧版更新器和系统记的授权都靠这个身份认新版，证书丢了就认不出（docs/releasing.md）。
 * 没给证书就 ad-hoc 签，只能本机的 alpha 包自己试用：每一版身份都不一样，更新时核不过、授权每次重来。
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import type { ReleaseChannel } from '@openatelier/sdk';
import { appRequirementOf } from '@openatelier/host-core/app-update-install';
import { ensureRcodesign } from './rcodesign.ts';

const HELPER_SUFFIX = '.app';
const FRAMEWORKS = join('Contents', 'Frameworks');

/** 正式签名要的东西：p12 和口令文件，以及应用要认的那张证书的 SHA-1（signing.json 的 `certificateSha1`）。 */
export interface SigningIdentity {
  readonly p12File: string;
  readonly p12PasswordFile: string;
  readonly certificateSha1: string;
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
      `=${appRequirementOf(bundleId, identity.certificateSha1)}`,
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
