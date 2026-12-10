/**
 * 冒充 GitHub Release 的假服务（需求 0225）：一份内存里的 release 模型，加一个本机 HTTP 端口照 GitHub 的下载路径读它。
 * 软件更新、插件、发布流水线的测试共用：
 * - 检查器、下载器经 `OPENATELIER_UPDATE_BASE_URL` 把 `https://github.com` 换成 {@link FakeGitHubReleases.baseUrl}，
 *   走的跟真的一样：`latest/download/` 302 到具体的 tag，`releases/download/` 再 302 到附件存储，附件支持 `Range`；
 * - 发布流水线不走 HTTP：它的 gh 薄接口换成直接改这份模型的假实现（建、传附件、发布、设 latest、删），
 *   发完再经下载端口自检，看到的跟客户端一致。
 * 规矩照 GitHub：草稿的附件下不到；预发布当不了 latest；删了 release，tag 还在。
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

const LOOPBACK = '127.0.0.1';
const OK = 200;
const PARTIAL_CONTENT = 206;
const FOUND = 302;
const NOT_FOUND = 404;
const RANGE_NOT_SATISFIABLE = 416;
const RANGE_PATTERN = /^bytes=(\d+)-$/;
/** 附件存储的路径前缀：GitHub 把下载跳到另一个域名，这里跳到同一个端口的这个前缀下。 */
const ASSET_PREFIX = '/assets/';

/** 建一条 release 要的。 */
export interface FakeReleaseInput {
  readonly tag: string;
  /** 预发布：软件和插件的 release 都是，GitHub 规定它当不了 latest。 */
  readonly isPrerelease?: boolean;
  /** 草稿：附件下不到，发布以后才有。 */
  readonly isDraft?: boolean;
  /** tag 打在哪个提交上（GitHub 的 `target_commitish`），不给是空串。 */
  readonly targetCommit?: string;
}

/** 一个附件：名字和字节数（gh 列 release 时也带着大小）。 */
export interface FakeAssetView {
  readonly name: string;
  readonly size: number;
}

/** 模型里的一条 release（给测试看的快照）。 */
export interface FakeReleaseView {
  readonly tag: string;
  readonly isPrerelease: boolean;
  readonly isDraft: boolean;
  readonly targetCommit: string;
  readonly assets: readonly FakeAssetView[];
}

/** 收到的一次附件下载。 */
export interface FakeDownload {
  readonly tag: string;
  readonly name: string;
  /** 请求头里的 `Range`，没有是 undefined。 */
  readonly range: string | undefined;
}

/** 跑起来的假 GitHub。 */
export interface FakeGitHubReleases {
  /** 形如 `http://127.0.0.1:<端口>`，用来换掉 `https://github.com`。 */
  readonly baseUrl: string;
  /** `owner/name`。 */
  readonly repository: string;
  /** 收到过的附件下载，按先后。 */
  readonly downloads: readonly FakeDownload[];
  /** @throws 这个 tag 已经有 release 时 */
  createRelease(input: FakeReleaseInput): void;
  /** 同名的附件覆盖掉。@throws 没有这条 release 时 */
  uploadAsset(tag: string, name: string, content: Buffer | string): void;
  /** 草稿转正式。@throws 没有这条 release 时 */
  publishRelease(tag: string): void;
  /** @throws 没有这条 release、它是预发布或草稿时 */
  setLatest(tag: string): void;
  /** 删 release，tag 留着；删的是 latest 就没有 latest 了。@throws 没有这条 release 时 */
  deleteRelease(tag: string): void;
  /** @throws 没有这个 tag、或者它还有 release 时（先删 release） */
  deleteTag(tag: string): void;
  releases(): readonly FakeReleaseView[];
  tags(): readonly string[];
  latestTag(): string | undefined;
  /** 下一次附件下载只发前 `bytes` 个字节就断开，用来测断点续传。 */
  interruptNextDownload(bytes: number): void;
  close(): Promise<void>;
}

interface StoredRelease {
  readonly tag: string;
  readonly isPrerelease: boolean;
  readonly targetCommit: string;
  isDraft: boolean;
  readonly assets: Map<string, Buffer>;
}

/** 一个请求要回什么：跳到哪、发哪段字节、还是没有。 */
type Answer =
  | { readonly kind: 'redirect'; readonly location: string }
  | { readonly kind: 'asset'; readonly download: FakeDownload; readonly content: Buffer }
  | { readonly kind: 'missing' };

class FakeReleaseStore {
  readonly #releases = new Map<string, StoredRelease>();
  readonly #tags = new Set<string>();
  #latest: string | undefined;

  create(input: FakeReleaseInput): void {
    if (this.#releases.has(input.tag)) {
      throw new Error(`已经有 ${input.tag} 这条 release 了`);
    }
    this.#releases.set(input.tag, {
      tag: input.tag,
      isPrerelease: input.isPrerelease ?? false,
      isDraft: input.isDraft ?? false,
      targetCommit: input.targetCommit ?? '',
      assets: new Map(),
    });
    this.#tags.add(input.tag);
  }

  release(tag: string): StoredRelease {
    const release = this.#releases.get(tag);
    if (release === undefined) {
      throw new Error(`没有 ${tag} 这条 release`);
    }
    return release;
  }

  setLatest(tag: string): void {
    const release = this.release(tag);
    if (release.isPrerelease || release.isDraft) {
      throw new Error(`${tag} 是预发布或草稿，当不了 latest`);
    }
    this.#latest = tag;
  }

  delete(tag: string): void {
    this.release(tag);
    this.#releases.delete(tag);
    if (this.#latest === tag) {
      this.#latest = undefined;
    }
  }

  deleteTag(tag: string): void {
    if (!this.#tags.has(tag)) {
      throw new Error(`没有 ${tag} 这个 tag`);
    }
    if (this.#releases.has(tag)) {
      throw new Error(`${tag} 还有 release，先删 release`);
    }
    this.#tags.delete(tag);
  }

  views(): FakeReleaseView[] {
    return [...this.#releases.values()].map((release) => ({
      tag: release.tag,
      isPrerelease: release.isPrerelease,
      isDraft: release.isDraft,
      targetCommit: release.targetCommit,
      assets: [...release.assets].map(([name, content]) => ({ name, size: content.length })),
    }));
  }

  tags(): string[] {
    return [...this.#tags];
  }

  latest(): string | undefined {
    return this.#latest;
  }

  /** 发布了的 release 里的一个附件；草稿的、没有的是 undefined。 */
  publishedAsset(tag: string, name: string): Buffer | undefined {
    const release = this.#releases.get(tag);
    return release === undefined || release.isDraft ? undefined : release.assets.get(name);
  }
}

function segmentsOf(url: string | undefined): string[] {
  const path = new URL(url ?? '/', 'http://fake').pathname;
  return path
    .split('/')
    .filter((segment) => segment !== '')
    .map((segment) => decodeURIComponent(segment));
}

/** 附件存储 `/assets/<tag>/<文件>`：发布了的才有。 */
function assetAnswer(request: IncomingMessage, store: FakeReleaseStore): Answer {
  const [, tag = '', name = ''] = segmentsOf(request.url);
  const content = store.publishedAsset(tag, name);
  return content === undefined
    ? { kind: 'missing' }
    : { kind: 'asset', download: { tag, name, range: request.headers.range }, content };
}

/** `<仓库>/releases/` 下面的 `latest/download/<文件>` 和 `download/<tag>/<文件>`：都是跳转。 */
function releasePathAnswer(path: string, store: FakeReleaseStore, repository: string): Answer {
  const [kind, second = '', third = ''] = path.split('/');
  const latest = store.latest();
  if (kind === 'latest' && second === 'download' && latest !== undefined) {
    return {
      kind: 'redirect',
      location: `/${repository}/releases/download/${encodeURIComponent(latest)}/${encodeURIComponent(third)}`,
    };
  }
  if (kind === 'download' && store.publishedAsset(second, third) !== undefined) {
    return {
      kind: 'redirect',
      location: `${ASSET_PREFIX}${encodeURIComponent(second)}/${encodeURIComponent(third)}`,
    };
  }
  return { kind: 'missing' };
}

/** 照 GitHub 的三种下载路径回答：`latest/download/<文件>`、`download/<tag>/<文件>`、附件存储。 */
function answerOf(request: IncomingMessage, store: FakeReleaseStore, repository: string): Answer {
  if (request.url?.startsWith(ASSET_PREFIX) === true) {
    return assetAnswer(request, store);
  }
  const path = segmentsOf(request.url).join('/');
  const repositoryPrefix = `${repository}/releases/`;
  return path.startsWith(repositoryPrefix)
    ? releasePathAnswer(path.slice(repositoryPrefix.length), store, repository)
    : { kind: 'missing' };
}

/** 发附件：带 `Range: bytes=N-` 的从第 N 个字节发（206），N 超出就 416。 */
function sendAsset(
  response: ServerResponse,
  content: Buffer,
  input: {
    readonly range: string | undefined;
    readonly cutAfter: number | undefined;
  },
): void {
  const match = input.range === undefined ? null : RANGE_PATTERN.exec(input.range);
  const start = match === null ? 0 : Number(match[1]);
  if (start >= content.length && match !== null) {
    response.writeHead(RANGE_NOT_SATISFIABLE, {
      'content-range': `bytes */${String(content.length)}`,
    });
    response.end();
    return;
  }
  const body = content.subarray(start);
  const headers: Record<string, string> = {
    'content-type': 'application/octet-stream',
    'content-length': String(body.length),
    'accept-ranges': 'bytes',
  };
  if (match !== null) {
    headers['content-range'] =
      `bytes ${String(start)}-${String(content.length - 1)}/${String(content.length)}`;
  }
  response.writeHead(match === null ? OK : PARTIAL_CONTENT, headers);
  if (input.cutAfter === undefined) {
    response.end(body);
    return;
  }
  // 发一部分就断开：客户端会收到一个提前结束的响应
  response.write(body.subarray(0, input.cutAfter), () => response.destroy());
}

/**
 * 起一个假 GitHub：模型是空的，测试自己建 release、传附件。
 * @param repository `owner/name`，跟被测的代码里写的仓库常量一致
 */
export async function startFakeGitHubReleases(repository: string): Promise<FakeGitHubReleases> {
  const store = new FakeReleaseStore();
  const downloads: FakeDownload[] = [];
  let cutNextAfter: number | undefined;
  const server = createServer((request, response) => {
    const answer = answerOf(request, store, repository);
    if (answer.kind === 'redirect') {
      response.writeHead(FOUND, { location: answer.location });
      response.end();
      return;
    }
    if (answer.kind === 'missing') {
      response.writeHead(NOT_FOUND);
      response.end();
      return;
    }
    downloads.push(answer.download);
    const cutAfter = cutNextAfter;
    cutNextAfter = undefined;
    sendAsset(response, answer.content, { range: answer.download.range, cutAfter });
  });
  await new Promise<void>((resolve) => server.listen(0, LOOPBACK, resolve));
  const address: AddressInfo | string | null = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('假 GitHub 没拿到 TCP 端口');
  }
  return {
    baseUrl: `http://${LOOPBACK}:${String(address.port)}`,
    repository,
    downloads,
    createRelease: (input) => store.create(input),
    uploadAsset: (tag, name, content) => {
      store.release(tag).assets.set(name, Buffer.from(content));
    },
    publishRelease: (tag) => {
      store.release(tag).isDraft = false;
    },
    setLatest: (tag) => store.setLatest(tag),
    deleteRelease: (tag) => store.delete(tag),
    deleteTag: (tag) => store.deleteTag(tag),
    releases: () => store.views(),
    tags: () => store.tags(),
    latestTag: () => store.latest(),
    interruptNextDownload: (bytes) => {
      cutNextAfter = bytes;
    },
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error === undefined ? resolve() : reject(error))),
      );
    },
  };
}
