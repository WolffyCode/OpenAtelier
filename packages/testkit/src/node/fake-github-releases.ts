/**
 * 冒充 GitHub Release 的假服务（需求 0225）：一份内存里的 release 模型，加两个本机端口照 GitHub 的下载路径读它。
 * 软件更新、插件、发布流水线的测试共用：
 * - 检查器、下载器照更新上下文里的 `baseUrl` 去查，测试把它换成 {@link FakeGitHubReleases.baseUrl}（测试包里是主进程的测试开关换的），
 *   走的跟真的一样：`latest/download/` 302 到具体 tag 的绝对地址，`releases/download/` 再 302 到**另一个源**上的附件
 *   存储（地址不透明、带查询串，跟真 GitHub 的 release-assets 域名一样），附件支持 `Range`。客户端只能用
 *   `new URL(location, 请求地址)` 跟着走，不能从跳转地址里推文件名；
 * - 发布流水线不走 HTTP：它的 gh 薄接口换成直接改这份模型的假实现（建、传附件、发布、设 latest、删），
 *   发完再经下载端口自检，看到的跟客户端一致。
 * 规矩照 GitHub，并按主人要开的「不可改 release」：草稿不建 tag、附件下不到；发布以后不能再传附件；发布过的 tag
 * 名删了 release、删了 tag 都不能再用（没发布过的草稿删了能再建）；预发布当不了 latest；新发布的正式 release
 * 默认就是 latest；删了 latest 那条，回落到最近发布的那条正式 release〔推理：GitHub 文档说 latest 按创建时间和
 * 版本号算，没实测删掉以后的行为〕。
 */
import { createHash } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

const LOOPBACK = '127.0.0.1';
const OK = 200;
const PARTIAL_CONTENT = 206;
const FOUND = 302;
const NOT_FOUND = 404;
const RANGE_NOT_SATISFIABLE = 416;
const RANGE_PATTERN = /^bytes=(\d+)-$/;
/** GitHub 的时间精确到秒：`2026-12-10T22:12:56Z`。 */
const MILLISECONDS = /\.\d{3}Z$/;
/** 附件存储的地址后面带的查询串：真 GitHub 的附件地址是签过名的，带一长串参数。 */
const STORAGE_QUERY = 'sp=r&sv=2026-12-10&sig=fake';

/** 建一条 release 要的。 */
export interface FakeReleaseInput {
  readonly tag: string;
  /** 预发布：软件和插件的 release 都是，GitHub 规定它当不了 latest。 */
  readonly isPrerelease?: boolean;
  /** 草稿：不建 tag、附件下不到，发布以后才有。 */
  readonly isDraft?: boolean;
  /** tag 打在哪个提交上（GitHub 的 `target_commitish`），不给是空串。 */
  readonly targetCommit?: string;
  /** 标题（GitHub 的 `name`），不给是空串：真 GitHub 没填时 API 里也是空的，只在页面上拿 tag 名顶上。 */
  readonly title?: string;
}

/** 一个附件：名字、字节数、GitHub 上传时算的 `digest`（`sha256:<十六进制>`），列 release 时都带着。 */
export interface FakeAssetView {
  readonly name: string;
  readonly size: number;
  readonly digest: string;
}

/** 模型里的一条 release（给测试看的快照）。 */
export interface FakeReleaseView {
  readonly tag: string;
  readonly isPrerelease: boolean;
  readonly isDraft: boolean;
  readonly targetCommit: string;
  readonly title: string;
  /** 发布时间（GitHub 的 `published_at`，精确到秒）；草稿是 null。 */
  readonly publishedAt: string | null;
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
  /** @throws 这个 tag 已经有 release、或者这个 tag 名发布过时 */
  createRelease(input: FakeReleaseInput): void;
  /** 同名的附件覆盖掉。@throws 没有这条 release、它已经发布了时（不可改 release） */
  uploadAsset(tag: string, name: string, content: Buffer | string): void;
  /** 草稿转正式，这时才建 tag；正式版默认成为 latest。@throws 没有这条 release 时 */
  publishRelease(tag: string): void;
  /**
   * 照发布流水线发一条：先建草稿、传齐附件，再发布（不可改 release 发布以后就传不了了）。
   * @throws 同 {@link createRelease}
   */
  publishWithAssets(
    input: Omit<FakeReleaseInput, 'isDraft'>,
    assets: Readonly<Record<string, Buffer | string>>,
  ): void;
  /** @throws 没有这条 release、它是预发布或草稿时 */
  setLatest(tag: string): void;
  /** 改标题：草稿和已发布的都能改（不可改 release 只锁附件和 tag）。@throws 没有这条 release 时 */
  setReleaseTitle(tag: string, title: string): void;
  /** 删 release，tag 留着；删的是 latest 就回落到最近发布的那条正式 release。@throws 没有这条 release 时 */
  deleteRelease(tag: string): void;
  /** 删了以后名字也不能再用（发布过）。@throws 没有这个 tag（比如草稿）、或者它还有 release 时（先删 release） */
  deleteTag(tag: string): void;
  releases(): readonly FakeReleaseView[];
  tags(): readonly string[];
  latestTag(): string | undefined;
  /** 下一次附件下载只发前 `bytes` 个字节就断开，用来测断点续传。 */
  interruptNextDownload(bytes: number): void;
  /** 下一次附件下载发了前 `bytes` 个字节就停住、连接不断，用来测下到一半取消。 */
  stallNextDownload(bytes: number): void;
  close(): Promise<void>;
}

interface StoredRelease {
  readonly tag: string;
  readonly isPrerelease: boolean;
  readonly targetCommit: string;
  title: string;
  isDraft: boolean;
  /** 第几个发布的（草稿是 undefined）：删了 latest 以后按它回落。 */
  publishedOrder: number | undefined;
  publishedAt: string | null;
  readonly assets: Map<string, Buffer>;
}

/** 附件存储里的一个附件：地址里只有不透明的编号。 */
interface StoredAsset {
  readonly tag: string;
  readonly name: string;
}

class FakeReleaseStore {
  readonly #releases = new Map<string, StoredRelease>();
  readonly #tags = new Set<string>();
  /** 发布过的 tag 名：不可改 release 发布以后，删了 release、删了 tag，这个名字都不能再用。草稿没发布过，不算。 */
  readonly #publishedTagNames = new Set<string>();
  readonly #assetIds = new Map<string, StoredAsset>();
  #latest: string | undefined;
  #publishCount = 0;
  #assetCount = 0;

  create(input: FakeReleaseInput): void {
    if (this.#releases.has(input.tag)) {
      throw new Error(`已经有 ${input.tag} 这条 release 了`);
    }
    if (this.#publishedTagNames.has(input.tag)) {
      throw new Error(`${input.tag} 这个 tag 名发布过，不能再用（不可改 release）`);
    }
    const release: StoredRelease = {
      tag: input.tag,
      isPrerelease: input.isPrerelease ?? false,
      targetCommit: input.targetCommit ?? '',
      title: input.title ?? '',
      isDraft: true,
      publishedOrder: undefined,
      publishedAt: null,
      assets: new Map(),
    };
    this.#releases.set(input.tag, release);
    if (input.isDraft !== true) {
      this.publish(input.tag);
    }
  }

  release(tag: string): StoredRelease {
    const release = this.#releases.get(tag);
    if (release === undefined) {
      throw new Error(`没有 ${tag} 这条 release`);
    }
    return release;
  }

  upload(tag: string, name: string, content: Buffer): void {
    const release = this.release(tag);
    if (!release.isDraft) {
      throw new Error(`${tag} 已经发布了，不能再传附件（不可改 release）`);
    }
    release.assets.set(name, content);
  }

  publish(tag: string): void {
    const release = this.release(tag);
    if (!release.isDraft) {
      return;
    }
    release.isDraft = false;
    this.#publishCount += 1;
    release.publishedOrder = this.#publishCount;
    release.publishedAt = new Date().toISOString().replace(MILLISECONDS, 'Z');
    this.#tags.add(tag);
    this.#publishedTagNames.add(tag);
    for (const name of release.assets.keys()) {
      this.#assetCount += 1;
      this.#assetIds.set(String(this.#assetCount), { tag, name });
    }
    // GitHub：新发布的正式 release 默认（make_latest 默认 true）就是 latest
    if (!release.isPrerelease) {
      this.#latest = tag;
    }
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
    for (const [id, asset] of this.#assetIds) {
      if (asset.tag === tag) {
        this.#assetIds.delete(id);
      }
    }
    if (this.#latest === tag) {
      this.#latest = this.#newestPublishedRelease();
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
      title: release.title,
      publishedAt: release.publishedAt,
      assets: [...release.assets].map(([name, content]) => ({
        name,
        size: content.length,
        digest: `sha256:${createHash('sha256').update(content).digest('hex')}`,
      })),
    }));
  }

  tags(): string[] {
    return [...this.#tags];
  }

  latest(): string | undefined {
    return this.#latest;
  }

  /** 发布了的 release 里的一个附件的存储编号；草稿的、没有的是 undefined。 */
  assetIdOf(tag: string, name: string): string | undefined {
    for (const [id, asset] of this.#assetIds) {
      if (asset.tag === tag && asset.name === name) {
        return id;
      }
    }
    return undefined;
  }

  assetById(id: string): { readonly asset: StoredAsset; readonly content: Buffer } | undefined {
    const asset = this.#assetIds.get(id);
    const content =
      asset === undefined ? undefined : this.#releases.get(asset.tag)?.assets.get(asset.name);
    return asset === undefined || content === undefined ? undefined : { asset, content };
  }

  #newestPublishedRelease(): string | undefined {
    const candidates = [...this.#releases.values()].filter(
      (release) => !release.isDraft && !release.isPrerelease,
    );
    const newest = candidates.toSorted(
      (left, right) => (right.publishedOrder ?? 0) - (left.publishedOrder ?? 0),
    )[0];
    return newest?.tag;
  }
}

function pathSegmentsOf(url: string | undefined): string[] {
  const path = new URL(url ?? '/', 'http://fake').pathname;
  return path
    .split('/')
    .filter((segment) => segment !== '')
    .map((segment) => decodeURIComponent(segment));
}

function redirect(response: ServerResponse, location: string): void {
  response.writeHead(FOUND, { location });
  response.end();
}

function missing(response: ServerResponse): void {
  response.writeHead(NOT_FOUND);
  response.end();
}

/** 网站那个源：`<仓库>/releases/latest/download/<文件>` 和 `<仓库>/releases/download/<tag>/<文件>`，都是跳转。 */
function answerSite(
  request: IncomingMessage,
  response: ServerResponse,
  context: { readonly store: FakeReleaseStore; readonly repository: string; readonly urls: Urls },
): void {
  const { store, repository, urls } = context;
  const path = pathSegmentsOf(request.url).join('/');
  const prefix = `${repository}/releases/`;
  const [kind, second = '', third = ''] = path.startsWith(prefix)
    ? path.slice(prefix.length).split('/')
    : [];
  const latest = store.latest();
  if (kind === 'latest' && second === 'download' && latest !== undefined) {
    const download = `/${repository}/releases/download/${encodeURIComponent(latest)}/${encodeURIComponent(third)}`;
    redirect(response, new URL(download, urls.site).href);
    return;
  }
  const assetId = kind === 'download' ? store.assetIdOf(second, third) : undefined;
  if (assetId === undefined) {
    missing(response);
    return;
  }
  redirect(response, `${urls.storage}/release-assets/${assetId}?${STORAGE_QUERY}`);
}

/** 下一次附件下载怎么发：`cut` 发 `bytes` 个字节就断开；`stall` 发 `bytes` 个字节就停住不发也不断，等客户端自己放弃。 */
interface DownloadMischief {
  readonly kind: 'cut' | 'stall';
  readonly bytes: number;
}

/** 发附件：带 `Range: bytes=N-` 的从第 N 个字节发（206），N 超出就 416。 */
function sendAsset(
  response: ServerResponse,
  content: Buffer,
  input: { readonly range: string | undefined; readonly mischief: DownloadMischief | undefined },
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
  const { mischief } = input;
  if (mischief === undefined) {
    response.end(body);
    return;
  }
  if (mischief.kind === 'stall') {
    // 发一部分就停住：连接开着，客户端取消或者假 GitHub 关掉时才断
    response.write(body.subarray(0, mischief.bytes));
    return;
  }
  // 发一部分就断开：客户端会收到一个提前结束的响应
  response.write(body.subarray(0, mischief.bytes), () => response.destroy());
}

interface Urls {
  readonly site: string;
  readonly storage: string;
}

async function listen(server: Server, label: string): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, LOOPBACK, resolve));
  const address: AddressInfo | string | null = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error(`假 GitHub 的${label}没拿到 TCP 端口`);
  }
  return `http://${LOOPBACK}:${String(address.port)}`;
}

async function closeServer(server: Server): Promise<void> {
  server.closeAllConnections();
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error === undefined ? resolve() : reject(error))),
  );
}

/**
 * 起一个假 GitHub：模型是空的，测试自己建 release、传附件。网站和附件存储是两个端口（两个源）。
 * @param repository `owner/name`，跟被测的代码里写的仓库常量一致
 */
export async function startFakeGitHubReleases(repository: string): Promise<FakeGitHubReleases> {
  const store = new FakeReleaseStore();
  const downloads: FakeDownload[] = [];
  const urls = { site: '', storage: '' };
  let nextMischief: DownloadMischief | undefined;
  const site = createServer((request, response) =>
    answerSite(request, response, { store, repository, urls }),
  );
  const storage = createServer((request, response) => {
    const [kind, id = ''] = pathSegmentsOf(request.url);
    const found = kind === 'release-assets' ? store.assetById(id) : undefined;
    if (found === undefined) {
      missing(response);
      return;
    }
    const range = request.headers.range;
    downloads.push({ tag: found.asset.tag, name: found.asset.name, range });
    const mischief = nextMischief;
    nextMischief = undefined;
    sendAsset(response, found.content, { range, mischief });
  });
  urls.site = await listen(site, '网站');
  urls.storage = await listen(storage, '附件存储');
  return {
    baseUrl: urls.site,
    repository,
    downloads,
    createRelease: (input) => store.create(input),
    uploadAsset: (tag, name, content) => store.upload(tag, name, Buffer.from(content)),
    publishRelease: (tag) => store.publish(tag),
    publishWithAssets: (input, assets) => {
      store.create({ ...input, isDraft: true });
      for (const [name, content] of Object.entries(assets)) {
        store.upload(input.tag, name, Buffer.from(content));
      }
      store.publish(input.tag);
    },
    setLatest: (tag) => store.setLatest(tag),
    setReleaseTitle: (tag, title) => {
      store.release(tag).title = title;
    },
    deleteRelease: (tag) => store.delete(tag),
    deleteTag: (tag) => store.deleteTag(tag),
    releases: () => store.views(),
    tags: () => store.tags(),
    latestTag: () => store.latest(),
    interruptNextDownload: (bytes) => {
      nextMischief = { kind: 'cut', bytes };
    },
    stallNextDownload: (bytes) => {
      nextMischief = { kind: 'stall', bytes };
    },
    close: async () => {
      await Promise.all([closeServer(site), closeServer(storage)]);
    },
  };
}
