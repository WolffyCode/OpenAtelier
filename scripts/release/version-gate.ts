/**
 * 版本门禁（需求 0184；0247 起软件和每个插件共用）：算出来的版本号跟这个单元已发布的 release 比，定发不发。
 */
import { compareVersions } from '@openatelier/sdk';
import type { GitHubRelease } from './github-releases.ts';

/**
 * - `publish`：没发过这一版；
 * - `unchanged`：这一版已经发过、而且这个单元从那以后没改。
 */
export type ReleaseDecision = 'publish' | 'unchanged';

/** 已发布的一版（撤回过的也算）：版本号、release、这一版该有的附件（不知道大小的不核大小）。 */
export interface PublishedVersion {
  readonly version: string;
  readonly release: GitHubRelease;
  readonly expectedAssets: readonly { readonly name: string; readonly size?: number }[];
}

function hasAllAssets(published: PublishedVersion): boolean {
  return published.expectedAssets.every((file) =>
    published.release.assets.some(
      (asset) => asset.name === file.name && (file.size === undefined || asset.size === file.size),
    ),
  );
}

/**
 * 版本门禁，软件和每个插件共用：跟这个单元已发布的 release（撤回过的也算）比。
 * - 没发过、或者比已发布的最高版本大：发；
 * - 跟已发布的某一版一样，而且那一版的提交是这次 alpha 提交的祖先（或者就是它）、附件齐全：没改
 *   （只改了文档的合并进 beta 也是这样：版本号不变、提交变了）；
 * - 其余都失败，不覆盖已经发出去的包。
 * @throws 版本比已发布的小、一样但提交不是祖先、一样但附件不齐时
 */
export function decideVersion(input: {
  readonly version: string;
  readonly published: readonly PublishedVersion[];
  readonly isAncestorOfRelease: (commit: string) => boolean;
}): ReleaseDecision {
  const versions = input.published.map((published) => published.version);
  const highest = versions.toSorted((left, right) => compareVersions(right, left))[0];
  if (highest === undefined || compareVersions(input.version, highest) > 0) {
    return 'publish';
  }
  const same = input.published.find((published) => published.version === input.version);
  if (same === undefined) {
    throw new Error(`算出来的版本 ${input.version} 比已发布的最高版本 ${highest} 小：不发`);
  }
  if (!input.isAncestorOfRelease(same.release.targetCommit)) {
    throw new Error(
      `${input.version} 已经从 ${same.release.targetCommit} 发过，这次合进来的 alpha 提交不在它后面：不覆盖`,
    );
  }
  if (!hasAllAssets(same)) {
    throw new Error(`${input.version} 已经发过，但 release ${same.release.tag} 的附件不齐`);
  }
  return 'unchanged';
}
