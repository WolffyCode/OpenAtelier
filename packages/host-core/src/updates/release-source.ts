import { createHash } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import type { ReleaseIndex } from '@openatelier/protocol';
import { writeFileAtomically } from '../fs/atomic-write.ts';
import {
  fetchBytes,
  redirectTargetOf,
  ReleaseStatusError,
  type ReleaseRequest,
} from './release-http.ts';
import { readSignedIndex } from './release-signing.ts';

/**
 * 拿最新的总清单（需求 0225）。先认准 latest 指的是哪一条 `index-<n>`，再从那一条拿清单和签名：两个文件分开从
 * `latest/download/` 拿的话，两次请求之间刚好发了新清单，就会拿到「新清单 + 旧签名」。
 * `sequence` 只增不减：见过的最大值和那一份的 sha256 记在 `updates/index-state.json`（软件和插件共用这一个记录）；
 * 更小的不用（有人拿旧清单骗着回退），一样大但内容不同的也不用。
 * index-cache.json 保存离线列表用的原始清单和签名；重启时重核签名、对水位，软件更新不读缓存。
 */

const INDEX_FILE = 'index.json';
const SIGNATURE_FILE = 'index.json.sig';
const INDEX_TAG_PATTERN = /\/releases\/download\/(index-(\d+))\/index\.json$/;
const INDEX_STATE_FORMAT = 1;
const INDEX_CACHE_FORMAT = 1;
const JSON_INDENT = 2;
// 跟原来 writeFile 不带权限、umask 022 时一样：更新记录不是私密的
const UPDATE_RECORD_MODE = 0o644;

const indexStateSchema = z.object({
  format: z.literal(INDEX_STATE_FORMAT),
  maxSequence: z.number().int().nonnegative(),
  sha256: z.string(),
});

type IndexState = z.output<typeof indexStateSchema>;

const indexCacheSchema = z.object({
  format: z.literal(INDEX_CACHE_FORMAT),
  checkedAt: z.iso.datetime(),
  index: z.string(),
  signature: z.string(),
});

/** 上一份成功核过的总清单，离线时给订阅者展示列表和检查时间。 */
export interface CachedReleaseIndex {
  readonly index: ReleaseIndex;
  readonly checkedAt: string;
}

/** 去哪拿、认哪一把清单公钥。 */
export interface ReleaseSourceOptions {
  /** `https://github.com`，测试换成本机的假服务。 */
  readonly baseUrl: string;
  /** `owner/name`。 */
  readonly repository: string;
  /** 认的那一把清单公钥（Ed25519 原始 32 字节的 base64）。 */
  readonly publicKey: string;
  /** host 数据目录。 */
  readonly home: string;
}

/**
 * 拿不到能用的总清单的种类（插件列表的 `index.error`，需求 0244）：`network` 连不上、超时；`http` 连上了但回的不对
 * （带状态码；latest 没跳到任何清单时没有状态码）；`invalid` 格式不对、序号跟所在的 release 对不上；`signature` 签名不对；
 * `stale` 比见过的旧、同一个序号内容却不一样；`internal` 检查本身出了错；`stopped` 检查已经停了。
 */
export type IndexFailureKind =
  'network' | 'http' | 'invalid' | 'signature' | 'stale' | 'internal' | 'stopped';

export type LatestIndex =
  | { readonly ok: true; readonly index: ReleaseIndex }
  | {
      readonly ok: false;
      readonly kind: IndexFailureKind;
      /** `http` 时服务器回的状态码。 */
      readonly status?: number;
      readonly problem: string;
    };

function indexStatePath(home: string): string {
  return join(home, 'updates', 'index-state.json');
}

function indexCachePath(home: string): string {
  return join(home, 'updates', 'index-cache.json');
}

async function readIndexState(home: string): Promise<IndexState | undefined> {
  try {
    const parsed = indexStateSchema.safeParse(
      JSON.parse(await readFile(indexStatePath(home), 'utf8')),
    );
    // 格式对不上就当没有，从 0 起
    return parsed.success ? parsed.data : undefined;
  } catch {
    // 还没记过、读不了、不是 JSON：都当没有
    return undefined;
  }
}

async function writeJson(
  path: string,
  value: unknown,
  log: (message: string) => void,
): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFileAtomically(path, {
    text: `${JSON.stringify(value, null, JSON_INDENT)}\n`,
    mode: UPDATE_RECORD_MODE,
    warn: log,
  });
}

/** 缓存不凭本地 JSON 自称可信：重新核原始签名，并与防回退记录核对。 */
export async function readCachedIndex(
  options: ReleaseSourceOptions,
): Promise<CachedReleaseIndex | undefined> {
  try {
    const cached = indexCacheSchema.parse(
      JSON.parse(await readFile(indexCachePath(options.home), 'utf8')),
    );
    const indexBytes = Buffer.from(cached.index, 'base64');
    const reading = readSignedIndex({
      indexBytes,
      signatureBytes: Buffer.from(cached.signature, 'base64'),
      publicKey: options.publicKey,
      repository: options.repository,
    });
    const state = await readIndexState(options.home);
    if (!reading.ok || state === undefined) {
      return undefined;
    }
    const sha256 = createHash('sha256').update(indexBytes).digest('hex');
    // 缓存必须就是记录的那一份；写缓存之前中断也不能把更早的那份重新当最新。
    const matches = reading.index.sequence === state.maxSequence && sha256 === state.sha256;
    return matches ? { index: reading.index, checkedAt: cached.checkedAt } : undefined;
  } catch {
    // 尚无缓存、格式不认识、被改坏了都当没有，不影响下一次联网检查。
    return undefined;
  }
}

// 软件更新在浮岛上照这句显示「检查失败：…」，回了不对的状态码也用同一句（0244 不改软件更新的文案）
function networkText(detail: string): string {
  return `网络不通，稍后再试（${detail}）`;
}

function networkProblem(error: unknown): LatestIndex {
  const detail = error instanceof Error ? error.message : String(error);
  if (error instanceof ReleaseStatusError) {
    return { ok: false, kind: 'http', status: error.status, problem: networkText(detail) };
  }
  return { ok: false, kind: 'network', problem: networkText(detail) };
}

function sequenceProblem(
  state: IndexState | undefined,
  sequence: number,
  sha256: string,
): string | undefined {
  if (state === undefined || sequence > state.maxSequence) {
    return undefined;
  }
  if (sequence < state.maxSequence) {
    return '拿到的清单比上次的旧，已忽略';
  }
  return sha256 === state.sha256 ? undefined : '拿到的清单跟上次同一个序号、内容却不一样，已忽略';
}

async function saveVerifiedIndex(
  home: string,
  snapshot: {
    indexBytes: Buffer;
    signatureBytes: Buffer;
    sequence: number;
    sha256: string;
    checkedAt: string;
  },
  log: (message: string) => void,
): Promise<void> {
  await writeJson(
    indexStatePath(home),
    {
      format: INDEX_STATE_FORMAT,
      maxSequence: snapshot.sequence,
      sha256: snapshot.sha256,
    },
    log,
  );
  try {
    await writeJson(
      indexCachePath(home),
      {
        format: INDEX_CACHE_FORMAT,
        checkedAt: snapshot.checkedAt,
        index: snapshot.indexBytes.toString('base64'),
        signature: snapshot.signatureBytes.toString('base64'),
      },
      log,
    );
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    log(`总清单缓存写不进，本次检查照常使用：${detail}`);
  }
}

interface CheckContext {
  readonly checkedAt: string;
  readonly log: (message: string) => void;
}

interface IndexDownload {
  readonly tag: string;
  readonly indexBytes: Buffer;
  readonly signatureBytes: Buffer;
}

/**
 * 拿不到、核不过都返回原因；防回退记录写失败会抛错，由 Feed 收口。缓存写失败不阻断软件更新。
 */
export async function fetchLatestIndex(
  options: ReleaseSourceOptions,
  request: ReleaseRequest,
  check: CheckContext,
): Promise<LatestIndex> {
  const releases = `${options.baseUrl}/${options.repository}/releases`;
  let target: string | undefined;
  try {
    target = await redirectTargetOf(`${releases}/latest/download/${INDEX_FILE}`, request);
  } catch (error) {
    return networkProblem(error);
  }
  const match = target === undefined ? null : INDEX_TAG_PATTERN.exec(new URL(target).pathname);
  const tag = match?.[1];
  if (tag === undefined) {
    return { ok: false, kind: 'http', problem: '还没有发布过的清单' };
  }
  let indexBytes: Buffer;
  let signatureBytes: Buffer;
  try {
    [indexBytes, signatureBytes] = await Promise.all([
      fetchBytes(`${releases}/download/${tag}/${INDEX_FILE}`, request),
      fetchBytes(`${releases}/download/${tag}/${SIGNATURE_FILE}`, request),
    ]);
  } catch (error) {
    return networkProblem(error);
  }
  return acceptIndex(options, { tag, indexBytes, signatureBytes }, check);
}

async function acceptIndex(
  options: ReleaseSourceOptions,
  download: IndexDownload,
  check: CheckContext,
): Promise<LatestIndex> {
  const { tag, indexBytes, signatureBytes } = download;
  const reading = readSignedIndex({
    indexBytes,
    signatureBytes,
    publicKey: options.publicKey,
    repository: options.repository,
  });
  if (!reading.ok) {
    return reading;
  }
  if (`index-${String(reading.index.sequence)}` !== tag) {
    return {
      ok: false,
      kind: 'invalid',
      problem: `清单的序号 ${String(reading.index.sequence)} 跟它所在的 ${tag} 对不上`,
    };
  }
  const sha256 = createHash('sha256').update(indexBytes).digest('hex');
  const problem = sequenceProblem(
    await readIndexState(options.home),
    reading.index.sequence,
    sha256,
  );
  if (problem !== undefined) {
    return { ok: false, kind: 'stale', problem };
  }
  await saveVerifiedIndex(
    options.home,
    {
      indexBytes,
      signatureBytes,
      sequence: reading.index.sequence,
      sha256,
      checkedAt: check.checkedAt,
    },
    check.log,
  );
  return reading;
}
