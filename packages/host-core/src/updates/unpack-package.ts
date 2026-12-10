import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import {
  type PackageExpectation,
  type PackageVerification,
  verifyAppPackage,
} from './app-update-install.ts';

/**
 * 解开下好的软件包并核对（需求 0225，照 yyvpn 的 UpdatePackage）：新建空目录解开 → 里面恰好一个 `.app` →
 * {@link verifyAppPackage}。应用自己下载的文件不带隔离标记；万一带了就去掉，记一条。
 */

const run = promisify(execFile);
const APP_SUFFIX = '.app';
const QUARANTINE = 'com.apple.quarantine';
const BROKEN_PACKAGE = '安装包下载不完整或已损坏，请重试';

async function succeeds(command: string, args: readonly string[]): Promise<boolean> {
  try {
    await run(command, args);
    return true;
  } catch {
    // 命令以非 0 退出就是没过，原因由调用方给
    return false;
  }
}

async function unpack(zip: string, stagingRoot: string): Promise<string | undefined> {
  await mkdir(stagingRoot, { recursive: true });
  const directory = await mkdtemp(join(stagingRoot, 'unpack-'));
  // 不用 Node 的解压库：会弄坏框架里的符号链接
  if (!(await succeeds('ditto', ['-x', '-k', zip, directory]))) {
    return undefined;
  }
  const entries = await readdir(directory);
  const [onlyEntry] = entries;
  const isSingleApp = entries.length === 1 && onlyEntry?.endsWith(APP_SUFFIX) === true;
  return isSingleApp ? join(directory, onlyEntry) : undefined;
}

async function removeQuarantine(app: string): Promise<boolean> {
  const hasQuarantine = await succeeds('xattr', ['-p', QUARANTINE, app]);
  if (hasQuarantine) {
    await run('xattr', ['-dr', QUARANTINE, app]);
  }
  return hasQuarantine;
}

/** 解开核过的结果：过了给出解出来的 `.app` 和有没有去掉隔离标记。 */
export type UnpackedPackage =
  | { readonly ok: true; readonly app: string; readonly isQuarantineRemoved: boolean }
  | Extract<PackageVerification, { readonly ok: false }>;

/** 解开并核对。没过给出原因（措辞照 yyvpn），解开的目录留给调用方一起删。 */
export async function unpackAndVerify(input: {
  readonly zip: string;
  readonly stagingRoot: string;
  readonly expected: PackageExpectation;
}): Promise<UnpackedPackage> {
  const app = await unpack(input.zip, input.stagingRoot);
  if (app === undefined) {
    return { ok: false, problem: BROKEN_PACKAGE };
  }
  const verification = await verifyAppPackage(app, input.expected);
  if (!verification.ok) {
    return verification;
  }
  return { ok: true, app, isQuarantineRemoved: await removeQuarantine(app) };
}
