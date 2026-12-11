/**
 * 发布流水线测试用的 `ReleaseStore`（需求 0184）：建、传、发、删直接改 testkit 假 GitHub（0225）里的那份内存 release
 * 模型，下载附件走它照 GitHub 下载路径起的本机服务，跟 `gh release download` 一样经过 HTTP。软件更新的检查和下载
 * 读的也是同一份模型，所以「流水线发完、装好的软件看到的是什么」能在测试里接上。另外记下每一步，测试拿它核先后顺序。
 * 撤回记号这种不挂 release 的附注 tag 打在一个本地的测试仓库里：真流水线经 API 打在 GitHub 上，下一个 job 检出时
 * 带下来，读的一方（`readWithdrawals`）看到的是一样的东西。
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { type FakeGitHubReleases, startFakeGitHubReleases } from '@openatelier/testkit/node';
import type { AnnotatedTag, GitHubRelease, NewRelease, ReleaseStore } from '../github-releases.ts';
import { TEST_GITHUB_REPOSITORY } from './release-fixtures.ts';
import { environmentWithout, GIT_LOCATION_VARIABLES } from '../../lib/git-environment.ts';

const started: FakeGitHubReleases[] = [];

/** 起一个空的假 GitHub，仓库是 `TEST_GITHUB_REPOSITORY`；测试完用 `closeFakeGitHubs` 收掉。 */
async function startFakeGitHub(): Promise<FakeGitHubReleases> {
  const github = await startFakeGitHubReleases(TEST_GITHUB_REPOSITORY);
  started.push(github);
  return github;
}

/** 收掉这一轮起的假 GitHub（放在 afterEach 里）。 */
export async function closeFakeGitHubs(): Promise<void> {
  await Promise.all(started.splice(0).map(async (github) => github.close()));
}

/** 测试准备时直接放进去的一条 release（默认已发布）。 */
export interface SeededRelease {
  readonly tag: string;
  readonly targetCommit: string;
  readonly isPrerelease: boolean;
  readonly isDraft?: boolean;
  readonly title?: string;
  readonly files: Readonly<Record<string, Buffer | string>>;
}

export interface FakeReleaseStoreOptions {
  /** 让某个动作失败（比如 `publish index-3 latest`），模拟做到一半出错。 */
  readonly failOn?: string;
  /** 附注 tag 打在哪个本地 git 仓库里；不给就不能打。 */
  readonly tagRepository?: string;
}

export class FakeReleaseStore implements ReleaseStore {
  /** 做过的动作，比如 `create-draft app-v0.1.0-beta`、`upload app-v0.1.0-beta app-entry.json`。 */
  readonly calls: string[] = [];
  /** 建过的草稿，原样记下（测试核标题、正文）。 */
  readonly createdDrafts: NewRelease[] = [];
  /** 打过的附注 tag，原样记下（测试核传给 GitHub 的时间、说明）。 */
  readonly createdTags: AnnotatedTag[] = [];
  readonly github: FakeGitHubReleases;
  private readonly options: FakeReleaseStoreOptions;

  constructor(github: FakeGitHubReleases, options: FakeReleaseStoreOptions) {
    this.github = github;
    this.options = options;
  }

  /** 测试准备：直接在模型里放一条 release，不记进 `calls`。 */
  seed(release: SeededRelease): void {
    const isDraft = release.isDraft ?? false;
    this.github.createRelease({
      tag: release.tag,
      targetCommit: release.targetCommit,
      isPrerelease: release.isPrerelease,
      isDraft: true,
      ...(release.title === undefined ? {} : { title: release.title }),
    });
    for (const [name, content] of Object.entries(release.files)) {
      this.github.uploadAsset(release.tag, name, content);
    }
    if (!isDraft) {
      this.github.publishRelease(release.tag);
    }
  }

  async list(): Promise<GitHubRelease[]> {
    return this.github.releases().map((release) => ({ ...release, assets: [...release.assets] }));
  }

  async downloadAsset(tag: string, name: string): Promise<Buffer> {
    const url = `${this.github.baseUrl}/${this.github.repository}/releases/download/${tag}/${name}`;
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`假 GitHub：下载 ${tag} 的 ${name} 得到 ${String(response.status)}`);
    }
    return Buffer.from(await response.arrayBuffer());
  }

  async createDraft(release: NewRelease): Promise<void> {
    this.record(`create-draft ${release.tag}`);
    this.createdDrafts.push(release);
    this.github.createRelease({
      tag: release.tag,
      isPrerelease: release.isPrerelease,
      isDraft: true,
      targetCommit: release.targetCommit,
      title: release.title,
    });
  }

  async uploadAsset(tag: string, file: string): Promise<void> {
    this.record(`upload ${tag} ${basename(file)}`);
    // 开了「不可改 release」以后，发布了的附件就锁死了
    if (this.github.releases().some((release) => release.tag === tag && !release.isDraft)) {
      throw new Error(`假 GitHub：${tag} 已经发布，附件锁死了`);
    }
    this.github.uploadAsset(tag, basename(file), readFileSync(file));
  }

  async publish(tag: string, options: { readonly isLatest: boolean }): Promise<void> {
    this.record(`publish ${tag}${options.isLatest ? ' latest' : ''}`);
    this.github.publishRelease(tag);
    if (options.isLatest) {
      this.github.setLatest(tag);
    }
  }

  /** 跟 `gh release delete`（不带 --cleanup-tag）一样：只删 release，不碰 tag。 */
  async removeDraft(tag: string): Promise<void> {
    this.record(`remove-draft ${tag}`);
    this.github.deleteRelease(tag);
  }

  /** 跟 `gh release delete --cleanup-tag` 一样：先删 release，再删 tag；tag 不在就失败。 */
  async removePublished(tag: string): Promise<void> {
    this.record(`remove ${tag}`);
    this.github.deleteRelease(tag);
    this.github.deleteTag(tag);
  }

  async setTitle(tag: string, title: string): Promise<void> {
    this.record(`set-title ${tag} ${title}`);
    this.github.setReleaseTitle(tag, title);
  }

  /** 跟 GitHub 一样：同名的 tag 已经有了就失败。打 tag 的时间记成 `at`。 */
  async createAnnotatedTag(tag: AnnotatedTag): Promise<void> {
    this.record(`create-tag ${tag.name}`);
    this.createdTags.push(tag);
    execFileSync(
      'git',
      ['-C', this.tagRepository(), 'tag', '-a', tag.name, tag.targetCommit, '-m', tag.message],
      {
        stdio: 'ignore',
        env: { ...environmentWithout(GIT_LOCATION_VARIABLES), GIT_COMMITTER_DATE: tag.at },
      },
    );
  }

  /** 跟 GitHub 一样：tag 不在就失败。 */
  async removeTag(name: string): Promise<void> {
    this.record(`remove-tag ${name}`);
    execFileSync('git', ['-C', this.tagRepository(), 'tag', '-d', name], {
      stdio: 'ignore',
      env: environmentWithout(GIT_LOCATION_VARIABLES),
    });
  }

  private tagRepository(): string {
    if (this.options.tagRepository === undefined) {
      throw new Error('假 GitHub：没给打 tag 的仓库');
    }
    return this.options.tagRepository;
  }

  private record(call: string): void {
    this.calls.push(call);
    if (call === this.options.failOn) {
      throw new Error(`假 GitHub：${call} 失败`);
    }
  }
}

/** 起一个假 GitHub，返回改它的 `ReleaseStore`。 */
export async function fakeReleaseStore(
  options: FakeReleaseStoreOptions = {},
): Promise<FakeReleaseStore> {
  return new FakeReleaseStore(await startFakeGitHub(), options);
}
