/**
 * 发布流水线测试用的假 GitHub release（需求 0184）：照 GitHub 的规矩在内存里建、传、发、删，并记下每一步，测试拿它核
 * 先后顺序。只做流水线用到的那几个动作。
 */
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import type { GitHubRelease, NewRelease, ReleaseStore } from '../github-releases.ts';

/** 内存里的一条 release，附件带内容。 */
export interface FakeRelease {
  readonly tag: string;
  isDraft: boolean;
  readonly isPrerelease: boolean;
  readonly targetCommit: string;
  readonly title: string;
  readonly notes: string;
  readonly files: Map<string, Buffer>;
}

/** 测试准备时直接放进去的一条 release（默认已发布）。 */
export interface SeededRelease {
  readonly tag: string;
  readonly targetCommit: string;
  readonly isPrerelease: boolean;
  readonly isDraft?: boolean;
  readonly files: Readonly<Record<string, Buffer | string>>;
}

export class FakeReleaseStore implements ReleaseStore {
  readonly releases: FakeRelease[] = [];
  /** 做过的动作，比如 `create-draft app-v0.1.0-beta`、`upload app-v0.1.0-beta app-entry.json`。 */
  readonly calls: string[] = [];
  private latest: string | undefined;
  private readonly failOn: string | undefined;

  /** @param failOn 让某个动作失败（比如 `publish index-3`），模拟做到一半出错 */
  constructor(failOn: string | undefined) {
    this.failOn = failOn;
  }

  /** 现在是 latest 的那条的 tag。 */
  latestTag(): string | undefined {
    return this.latest;
  }

  seed(release: SeededRelease): void {
    const files = new Map(
      Object.entries(release.files).map(([name, content]) => [name, Buffer.from(content)]),
    );
    this.releases.push({
      tag: release.tag,
      isDraft: release.isDraft ?? false,
      isPrerelease: release.isPrerelease,
      targetCommit: release.targetCommit,
      title: release.tag,
      notes: '',
      files,
    });
  }

  async list(): Promise<GitHubRelease[]> {
    return this.releases.map((release) => ({
      tag: release.tag,
      isDraft: release.isDraft,
      isPrerelease: release.isPrerelease,
      targetCommit: release.targetCommit,
      assets: [...release.files].map(([name, content]) => ({ name, size: content.length })),
    }));
  }

  async downloadAsset(tag: string, name: string): Promise<Buffer> {
    const release = this.find(tag);
    const content = release.files.get(name);
    // 跟 gh 一样：草稿按 tag 下载不到
    if (release.isDraft || content === undefined) {
      throw new Error(`假 GitHub：${tag} 上没有能下载的 ${name}`);
    }
    return content;
  }

  async createDraft(release: NewRelease): Promise<void> {
    this.record(`create-draft ${release.tag}`);
    if (this.releases.some((candidate) => candidate.tag === release.tag)) {
      throw new Error(`假 GitHub：${release.tag} 已经有了`);
    }
    this.releases.push({ ...release, isDraft: true, files: new Map() });
  }

  async uploadAsset(tag: string, file: string): Promise<void> {
    this.record(`upload ${tag} ${basename(file)}`);
    const release = this.find(tag);
    if (!release.isDraft) {
      throw new Error(`假 GitHub：${tag} 已经发布，附件锁死了`);
    }
    release.files.set(basename(file), readFileSync(file));
  }

  async publish(tag: string, options: { readonly isLatest: boolean }): Promise<void> {
    this.record(`publish ${tag}${options.isLatest ? ' latest' : ''}`);
    const release = this.find(tag);
    release.isDraft = false;
    // GitHub：预发布当不了 latest
    if (options.isLatest && !release.isPrerelease) {
      this.latest = tag;
    }
  }

  async remove(tag: string): Promise<void> {
    this.record(`remove ${tag}`);
    this.releases.splice(this.releases.indexOf(this.find(tag)), 1);
    if (this.latest === tag) {
      this.latest = undefined;
    }
  }

  private record(call: string): void {
    this.calls.push(call);
    if (call === this.failOn) {
      throw new Error(`假 GitHub：${call} 失败`);
    }
  }

  private find(tag: string): FakeRelease {
    const release = this.releases.find((candidate) => candidate.tag === tag);
    if (release === undefined) {
      throw new Error(`假 GitHub：没有 release ${tag}`);
    }
    return release;
  }
}

export function fakeReleaseStore(options: { readonly failOn?: string } = {}): FakeReleaseStore {
  return new FakeReleaseStore(options.failOn);
}
