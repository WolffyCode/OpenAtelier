import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { chmod, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { hostIdSchema, type HostId } from '@openatelier/protocol';
import { ulid } from 'ulid';

const HOST_ID_FILE_NAME = 'host-id';
const HOST_ID_PATTERN = /^host_[0-9A-HJKMNP-TV-Z]{26}$/;
const CREDENTIAL_BYTES = 32;
const PRIVATE_FILE_MODE = 0o600;

function isMissingFile(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT';
}

function isExistingFile(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'EEXIST';
}

async function readHostId(path: string): Promise<HostId> {
  const content = (await readFile(path, 'utf8')).trim();
  if (!HOST_ID_PATTERN.test(content)) {
    throw new Error(`${path} 里的 hostId 不对：${content}`);
  }
  return hostIdSchema.parse(content);
}

/**
 * 读这台 host 的 id；第一次启动时生成 `host_` 加一个 ULID，写进 `<数据目录>/host-id`，以后不变。
 * @throws 文件内容不是合法的 hostId 时：不悄悄换一个新的，换了客户端手里的引用就全对不上了
 */
export async function loadHostId(home: string): Promise<HostId> {
  const path = join(home, HOST_ID_FILE_NAME);
  try {
    return await readHostId(path);
  } catch (error) {
    if (!isMissingFile(error)) {
      throw error;
    }
  }
  try {
    await writeFile(path, `host_${ulid()}\n`, { flag: 'wx', mode: PRIVATE_FILE_MODE });
  } catch (error) {
    // 同时启动的另一个进程先写了：用它写的
    if (!isExistingFile(error)) {
      throw error;
    }
  }
  return readHostId(path);
}

/** 这次启动的编号：每次启动换一个，客户端据此知道 host 重启过。 */
export function newHostEpoch(): string {
  return ulid();
}

/** 窗口凭据最短几个字符：跟 host 自己签的一样是 32 字节随机数的 base64url，短了猜得出来。 */
export const MIN_WINDOW_CREDENTIAL_LENGTH = 43;

/** 窗口凭据的核对。主链路只有一种角色 `window`，凭据可以有几份：测试凭据文件里的、拉起 host 的一方给的。 */
export interface WindowCredentials {
  /** `hello` 带来的凭据对不对；定长比较，不按长短泄露信息。 */
  verify(credential: string): boolean;
  /**
   * 再认一份凭据。
   * @throws 短于 {@link MIN_WINDOW_CREDENTIAL_LENGTH} 时
   */
  allow(credential: string): void;
}

function digest(value: string): Buffer {
  return createHash('sha256').update(value).digest();
}

function createWindowCredentials(): WindowCredentials {
  const allowed: Buffer[] = [];
  return {
    verify(candidate) {
      const candidateDigest = digest(candidate);
      return allowed.some((expected) => timingSafeEqual(candidateDigest, expected));
    },
    allow(credential) {
      if (credential.length < MIN_WINDOW_CREDENTIAL_LENGTH) {
        throw new Error(`窗口凭据至少要 ${MIN_WINDOW_CREDENTIAL_LENGTH} 个字符`);
      }
      allowed.push(digest(credential));
    },
  };
}

/**
 * 窗口凭据：给了文件就签一份写进去（0600），只在内存里留一份；之后经 `allow` 再认拉起 host 的一方给的。
 * 一份都没有时谁都连不上。测试凭据文件只给测试和开发用，配对是以后的需求。
 */
export async function issueWindowCredential(
  credentialFile: string | undefined,
): Promise<WindowCredentials> {
  const credentials = createWindowCredentials();
  if (credentialFile === undefined) {
    return credentials;
  }
  const credential = randomBytes(CREDENTIAL_BYTES).toString('base64url');
  await writeFile(credentialFile, credential, { mode: PRIVATE_FILE_MODE });
  // 文件已经存在时 mode 不生效，再设一遍
  await chmod(credentialFile, PRIVATE_FILE_MODE);
  credentials.allow(credential);
  return credentials;
}
