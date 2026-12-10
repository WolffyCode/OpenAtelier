/**
 * 签名工具 rcodesign（需求 0224）：Apple 的 codesign 不认没被系统信任的自签名身份，rcodesign 直接读 p12，
 * 不进钥匙串、不加信任、不弹框。版本钉死，下载后核 sha256 再解开，放在本机缓存里，本机和 CI 用同一份。
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cacheDir } from '../lib/cache-dir.ts';

const VERSION = '0.29.0';
const ARCHIVE_NAME = `apple-codesign-${VERSION}-macos-universal`;
const ARCHIVE_URL = `https://github.com/indygreg/apple-platform-rs/releases/download/apple-codesign%2F${VERSION}/${ARCHIVE_NAME}.tar.gz`;
/** 上游 release 页面公布的 sha256，钉死：换版本要一起换。 */
const ARCHIVE_SHA256 = 'd98372d5524226ccf9dc0eda03d4e4f5826182dabb2fc3f2bd303ed9113a748d';
const BINARY_NAME = 'rcodesign';

/** 缓存里的 rcodesign 在哪（不管下没下过）。 */
export function rcodesignPath(): string {
  return join(cacheDir('tools'), `rcodesign-${VERSION}`, BINARY_NAME);
}

/**
 * 拿到核过的 rcodesign：缓存里有就用，没有就下载、核 sha256、解开。下载用 curl，认 `HTTPS_PROXY`。
 * @throws 下载失败、sha256 对不上时（对不上就不解开，留着的只有临时目录，随即删掉）
 */
export function ensureRcodesign(): string {
  const binary = rcodesignPath();
  if (existsSync(binary)) {
    return binary;
  }
  const workDirectory = mkdtempSync(join(tmpdir(), 'openatelier-rcodesign-'));
  try {
    const archive = join(workDirectory, `${ARCHIVE_NAME}.tar.gz`);
    execFileSync(
      'curl',
      ['--fail', '--location', '--silent', '--show-error', '--output', archive, ARCHIVE_URL],
      {
        stdio: 'inherit',
      },
    );
    const digest = createHash('sha256').update(readFileSync(archive)).digest('hex');
    if (digest !== ARCHIVE_SHA256) {
      throw new Error(`下载的 rcodesign 的 sha256 是 ${digest}，应该是 ${ARCHIVE_SHA256}：不用它`);
    }
    execFileSync('tar', ['-xzf', archive, '-C', workDirectory]);
    mkdirSync(join(binary, '..'), { recursive: true });
    renameSync(join(workDirectory, ARCHIVE_NAME, BINARY_NAME), binary);
    return binary;
  } finally {
    // 只是下载用的临时目录，不进废纸篓
    rmSync(workDirectory, { recursive: true, force: true });
  }
}
