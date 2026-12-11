import { readdir, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { pluginFileOf, RemoteError, type PluginEntry } from '@openatelier/protocol';
import { ensurePrivateDirectory } from '../../fs/ensure-private-directory.ts';
import {
  downloadTo,
  HOST_PLATFORM,
  releaseAssetUrl,
  type ReleaseRequest,
} from '../../updates/release-http.ts';
import type { PluginStore } from '../store/plugin-store.ts';

const DOWNLOADS_DIRECTORY = 'downloads';
const PART_SUFFIX = '.part';

/** 建下载要的东西。 */
export interface PluginDownloadsOptions {
  /** 插件仓：下载放在它的 `staging/downloads/` 下（设计第 10.1 节），目录由它建。 */
  readonly store: Pick<PluginStore, 'paths' | 'ensureStaging'>;
  /** GitHub 的根地址；测试里换成假 GitHub（设计第 10.3 节）。 */
  readonly baseUrl: string;
  /** 代理；取消信号每次下载单给。 */
  readonly agent: ReleaseRequest['agent'];
  /** 这台机器在 `files` 里的键；只有测试换。 */
  readonly platform?: string;
}

/** 下好的一个包：在哪，以及条目里写的大小和 sha256（交给 K2 的五关校验核，在线装一定要传）。 */
export interface DownloadedPackage {
  readonly file: string;
  readonly size: number;
  readonly sha256: string;
}

interface DownloadInput {
  readonly signal: AbortSignal;
  /** 已经收到的、总共的字节数。 */
  readonly onProgress: (received: number, total: number) => void;
}

/**
 * 下插件包（设计第 10.1、10.4 节）：下到 `staging/downloads/<文件名>.part`，下完改名去掉 `.part`。
 * 断网、超时：`.part` 留着，下次用 `Range` 接着下；你点了取消：下了的删掉；校验没过：由调用方 {@link discard}。
 */
export class PluginDownloads {
  readonly #options: PluginDownloadsOptions;
  readonly #directory: string;

  constructor(options: PluginDownloadsOptions) {
    this.#options = options;
    this.#directory = join(options.store.paths.staging, DOWNLOADS_DIRECTORY);
  }

  /**
   * 下这一版给这台机器的包；已经下好的不再下。
   * @throws `NOT_FOUND`：条目里没有给这台机器的包；`CANCELED`：取消了（下了的已删）；网络、写盘的错原样抛（`.part` 留着）
   */
  async download(entry: PluginEntry, input: DownloadInput): Promise<DownloadedPackage> {
    const file = this.#fileOf(entry);
    const target = join(this.#directory, file.name);
    const downloaded = { file: target, size: file.size, sha256: file.sha256 };
    if (await isFileOfSize(target, file.size)) {
      return downloaded;
    }
    await this.#options.store.ensureStaging();
    await ensurePrivateDirectory(this.#directory);
    const part = `${target}${PART_SUFFIX}`;
    try {
      await downloadTo({
        url: releaseAssetUrl(this.#options.baseUrl, entry.tag, file.name),
        file: part,
        totalBytes: file.size,
        request: { agent: this.#options.agent, signal: input.signal },
        onProgress: (received) => input.onProgress(received, file.size),
      });
    } catch (error) {
      if (!input.signal.aborted) {
        throw error;
      }
      await this.discard(entry);
      throw new RemoteError({ code: 'CANCELED', message: `取消了下载 ${file.name}` });
    }
    await rename(part, target);
    return downloaded;
  }

  /** 删掉这一版的包，下好的、下到一半的都删：校验没过、装完了、取消了。 */
  async discard(entry: PluginEntry): Promise<void> {
    const target = join(this.#directory, this.#fileOf(entry).name);
    await rm(target, { force: true });
    await rm(`${target}${PART_SUFFIX}`, { force: true });
  }

  /**
   * host 启动时清下载目录（设计第 10.1 节）：不是总清单里哪个插件最新那一版的包，连同 `.part` 都删。
   * 回删了几个。
   */
  async sweep(latestEntries: readonly PluginEntry[]): Promise<number> {
    const kept = new Set(
      latestEntries.flatMap((entry) => {
        const file = pluginFileOf(entry, this.platform);
        return file === undefined ? [] : [file.name, `${file.name}${PART_SUFFIX}`];
      }),
    );
    const names = await readdir(this.#directory).catch((error: unknown) => {
      if (isMissing(error)) {
        return [];
      }
      throw error;
    });
    const stale = names.filter((name) => !kept.has(name));
    await Promise.all(stale.map((name) => rm(join(this.#directory, name), { force: true })));
    return stale.length;
  }

  /** 这台机器在 `files` 里的键：下哪个包、核包时对照条目的哪一项，都按它。 */
  get platform(): string {
    return this.#options.platform ?? HOST_PLATFORM;
  }

  #fileOf(entry: PluginEntry): NonNullable<ReturnType<typeof pluginFileOf>> {
    const file = pluginFileOf(entry, this.platform);
    if (file === undefined) {
      throw new RemoteError({
        code: 'NOT_FOUND',
        message: `${entry.tag} 没有给这台机器（${this.platform}）的包`,
      });
    }
    return file;
  }
}

function isMissing(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT';
}

async function isFileOfSize(path: string, size: number): Promise<boolean> {
  try {
    return (await stat(path)).size === size;
  } catch (error) {
    if (isMissing(error)) {
      return false;
    }
    throw error;
  }
}
