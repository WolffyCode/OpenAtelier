/**
 * 发布流水线跟 GitHub release 打交道只经过这一层（需求 0184）：实现是 `gh`，用工作流自带的 `GITHUB_TOKEN`；
 * 测试换成改内存模型的假实现。只放流水线用得到的几个动作，不做通用的 GitHub 客户端。
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);
/** 列 release 时附件的名字、大小和 digest 都在里面，几百条 release 也只有几兆。 */
const GH_OUTPUT_LIMIT_BYTES = 67_108_864;

export interface ReleaseAsset {
  readonly name: string;
  readonly size: number;
  /** GitHub 上传时算的 `sha256:<十六进制>`；2025 年 6 月以前传的附件没有，是 null。 */
  readonly digest: string | null;
}

/** GitHub 上的一条 release。草稿只有带写权限的令牌才看得到。 */
export interface GitHubRelease {
  readonly tag: string;
  readonly isDraft: boolean;
  readonly isPrerelease: boolean;
  /** 建 release 时给的目标提交。 */
  readonly targetCommit: string;
  /** 标题（GitHub 的 `name`）；没填过是空串。 */
  readonly title: string;
  /** 发布时间（ISO 8601，精确到秒）；草稿是 null。 */
  readonly publishedAt: string | null;
  readonly assets: readonly ReleaseAsset[];
}

/** 一个附注 tag：名字、指向的提交、说明、打的时间（ISO 8601）。 */
export interface AnnotatedTag {
  readonly name: string;
  readonly targetCommit: string;
  readonly message: string;
  readonly at: string;
}

export interface NewRelease {
  readonly tag: string;
  readonly targetCommit: string;
  readonly title: string;
  readonly notes: string;
  readonly isPrerelease: boolean;
}

export interface ReleaseStore {
  list(): Promise<GitHubRelease[]>;
  downloadAsset(tag: string, name: string): Promise<Buffer>;
  /** 建一条草稿。tag 要等发布时才真打上。 */
  createDraft(release: NewRelease): Promise<void>;
  /** 把本机的文件传成附件，附件名就是文件名。 */
  uploadAsset(tag: string, file: string): Promise<void>;
  /** 草稿转正。`isLatest` 显式给，不靠 GitHub 的默认值。 */
  publish(tag: string, options: { readonly isLatest: boolean }): Promise<void>;
  /** 删一条草稿。草稿还没有 tag（GitHub 等发布时才建），只删 release。 */
  removeDraft(tag: string): Promise<void>;
  /** 删一条已发布的 release，连 tag 一起删（先删 release 再删 tag）。 */
  removePublished(tag: string): Promise<void>;
  /** 改标题。不可改 release 只锁附件和 tag，标题照样能改。 */
  setTitle(tag: string, title: string): Promise<void>;
  /** 在 GitHub 上建一个附注 tag（不经过本地检出，用不着 git 凭据）。 */
  createAnnotatedTag(tag: AnnotatedTag): Promise<void>;
  /** 删掉一个不挂 release 的 tag（撤回记号这种）。 */
  removeTag(name: string): Promise<void>;
}

interface GhOptions {
  readonly isBinary?: boolean;
}

async function gh(args: readonly string[], options: GhOptions = {}): Promise<Buffer> {
  try {
    const { stdout } = await run('gh', [...args], {
      encoding: 'buffer',
      maxBuffer: GH_OUTPUT_LIMIT_BYTES,
    });
    return stdout;
  } catch (error) {
    const stderr: unknown = Reflect.get(Object(error), 'stderr');
    const detail = Buffer.isBuffer(stderr) ? stderr.toString('utf8').trim() : String(error);
    const what = options.isBinary === true ? `gh ${args[0] ?? ''}` : `gh ${args.join(' ')}`;
    throw new Error(`${what} 失败：${detail}`, { cause: error });
  }
}

/** 流水线经 API 打的 tag 记在 GitHub Actions 的机器人名下。 */
const TAGGER = {
  name: 'github-actions[bot]',
  email: '41898282+github-actions[bot]@users.noreply.github.com',
} as const;

/** `gh api --paginate --jq` 每条 release 一行 JSON。 */
const RELEASE_FIELDS =
  '.[] | {tag: .tag_name, isDraft: .draft, isPrerelease: .prerelease, targetCommit: .target_commitish, title: (.name // ""), publishedAt: .published_at, assets: [.assets[] | {name, size, digest}]}';

function stringField(record: unknown, key: string): string {
  const value: unknown = Reflect.get(Object(record), key);
  if (typeof value !== 'string') {
    throw new TypeError(`gh 列出的 release 里 ${key} 不是字符串`);
  }
  return value;
}

function booleanField(record: unknown, key: string): boolean {
  const value: unknown = Reflect.get(Object(record), key);
  if (typeof value !== 'boolean') {
    throw new TypeError(`gh 列出的 release 里 ${key} 不是布尔值`);
  }
  return value;
}

function nullableStringField(record: unknown, key: string): string | null {
  const value: unknown = Reflect.get(Object(record), key);
  return value === null ? null : stringField(record, key);
}

function parseAsset(record: unknown): ReleaseAsset {
  const size: unknown = Reflect.get(Object(record), 'size');
  if (typeof size !== 'number') {
    throw new TypeError('gh 列出的附件没有大小');
  }
  return { name: stringField(record, 'name'), size, digest: nullableStringField(record, 'digest') };
}

function parseReleaseLine(line: string): GitHubRelease {
  const record: unknown = JSON.parse(line);
  const assets: unknown = Reflect.get(Object(record), 'assets');
  if (!Array.isArray(assets)) {
    throw new TypeError(`gh 列出的 release 没有附件列表：${line}`);
  }
  return {
    tag: stringField(record, 'tag'),
    isDraft: booleanField(record, 'isDraft'),
    isPrerelease: booleanField(record, 'isPrerelease'),
    targetCommit: stringField(record, 'targetCommit'),
    title: stringField(record, 'title'),
    publishedAt: nullableStringField(record, 'publishedAt'),
    assets: assets.map((asset: unknown) => parseAsset(asset)),
  };
}

async function listReleasesWithGh(repository: string): Promise<GitHubRelease[]> {
  const output = await gh([
    'api',
    '--paginate',
    `repos/${repository}/releases?per_page=100`,
    '--jq',
    RELEASE_FIELDS,
  ]);
  return output
    .toString('utf8')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => parseReleaseLine(line));
}

/** GitHub REST：先建 tag 对象，再建指向它的 refs/tags/<名字>。-f 传的是原样的字符串，不会把 @ 开头的当文件读。 */
async function createAnnotatedTagWithGh(repository: string, tag: AnnotatedTag): Promise<void> {
  const tagObject = await gh([
    'api',
    `repos/${repository}/git/tags`,
    '-f',
    `tag=${tag.name}`,
    '-f',
    `message=${tag.message}`,
    '-f',
    `object=${tag.targetCommit}`,
    '-f',
    'type=commit',
    '-f',
    `tagger[name]=${TAGGER.name}`,
    '-f',
    `tagger[email]=${TAGGER.email}`,
    '-f',
    `tagger[date]=${tag.at}`,
    '--jq',
    '.sha',
  ]);
  await gh([
    'api',
    `repos/${repository}/git/refs`,
    '-f',
    `ref=refs/tags/${tag.name}`,
    '-f',
    `sha=${tagObject.toString('utf8').trim()}`,
  ]);
}

/** 用 `gh` 操作 `repository`（`owner/name`）的 release。 */
export function ghReleaseStore(repository: string): ReleaseStore {
  const repo = ['--repo', repository];
  return {
    async list() {
      return listReleasesWithGh(repository);
    },
    async downloadAsset(tag, name) {
      return gh(['release', 'download', tag, ...repo, '--pattern', name, '--output', '-'], {
        isBinary: true,
      });
    },
    async createDraft(release) {
      await gh([
        'release',
        'create',
        release.tag,
        ...repo,
        '--draft',
        ...(release.isPrerelease ? ['--prerelease'] : []),
        '--target',
        release.targetCommit,
        '--title',
        release.title,
        '--notes',
        release.notes,
      ]);
    },
    async uploadAsset(tag, file) {
      await gh(['release', 'upload', tag, ...repo, file]);
    },
    async publish(tag, options) {
      await gh([
        'release',
        'edit',
        tag,
        ...repo,
        '--draft=false',
        `--latest=${String(options.isLatest)}`,
      ]);
    },
    async removeDraft(tag) {
      // 不能带 --cleanup-tag：gh 删完 release 会无条件去删 tag，草稿没有 tag，这一步会失败
      await gh(['release', 'delete', tag, ...repo, '--yes']);
    },
    async removePublished(tag) {
      await gh(['release', 'delete', tag, ...repo, '--yes', '--cleanup-tag']);
    },
    async setTitle(tag, title) {
      await gh(['release', 'edit', tag, ...repo, '--title', title]);
    },
    async createAnnotatedTag(tag) {
      await createAnnotatedTagWithGh(repository, tag);
    },
    async removeTag(name) {
      await gh(['api', '-X', 'DELETE', `repos/${repository}/git/refs/tags/${name}`]);
    },
  };
}
