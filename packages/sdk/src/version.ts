/**
 * 软件和插件的版本号（需求 0106）。写成 `<三段>-<通道>`：`0.4.0-alpha`、`0.4.0-beta`、`0.4.0-release`；同一个号在同一个
 * 通道里再出一次加序号 `0.4.0-alpha.2`；本机构建加 `+<提交号>`，比较时不看。源码里只写三段，通道由构建所在的分支加。
 * 版本号只用来比大小；能不能在这个软件上跑看插件接口级别（`PLUGIN_API_LEVELS`），不看版本号。
 */

/** 三个通道，按从新到稳排：同一个三段号 alpha < beta < release。 */
export const RELEASE_CHANNELS = ['alpha', 'beta', 'release'] as const;

/** 一个通道，见 {@link RELEASE_CHANNELS}。 */
export type ReleaseChannel = (typeof RELEASE_CHANNELS)[number];

/** 是不是三个通道之一。 */
export function isReleaseChannel(text: string): text is ReleaseChannel {
  return RELEASE_CHANNELS.some((channel) => channel === text);
}

/** 是不是完整写法的版本号；不抛错。host 报来的版本号不一定合规，先用它判断再拆。 */
export function isFullVersion(text: string): boolean {
  return VERSION_PATTERN.test(text);
}

/** `channel` 是不是比 `reference` 更靠前（alpha 比 beta 更前）：插件的通道比软件的更前，说明它比软件更激进。 */
export function isChannelAheadOf(channel: ReleaseChannel, reference: ReleaseChannel): boolean {
  return RELEASE_CHANNELS.indexOf(channel) < RELEASE_CHANNELS.indexOf(reference);
}

/** 拆开的完整版本号。 */
export interface Version {
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
  readonly channel: ReleaseChannel;
  /** 同一个号同一个通道里第几次出；第一次不写序号，是 `null`。 */
  readonly sequence: number | null;
  /** `+` 后面的构建信息（本机构建是提交号）；没有是 `null`。 */
  readonly build: string | null;
}

// 跟 semver 一样，数字不许有前导零
const NUMBER = '(0|[1-9]\\d*)';
const CORE = `${NUMBER}\\.${NUMBER}\\.${NUMBER}`;
const CHANNEL = `(${RELEASE_CHANNELS.join('|')})`;
const SEQUENCE = '(?:\\.([1-9]\\d*))?';
const BUILD = '(?:\\+([0-9A-Za-z-]+(?:\\.[0-9A-Za-z-]+)*))?';
const CORE_VERSION_PATTERN = new RegExp(`^${CORE}$`);
const VERSION_PATTERN = new RegExp(`^${CORE}-${CHANNEL}${SEQUENCE}${BUILD}$`);

/** 是不是只有三段的号（源码里写的那种，还没加通道）。 */
export function isCoreVersion(text: string): boolean {
  return CORE_VERSION_PATTERN.test(text);
}

/**
 * 拆开一个完整版本号。
 * @throws 格式不对时：没写通道、通道不是那三个之一、序号写成 0 或带前导零、三段号不全
 */
export function parseVersion(text: string): Version {
  const match = VERSION_PATTERN.exec(text);
  if (match === null) {
    throw new Error(
      `版本号「${text}」要写成 <三段>-<通道>（通道是 ${RELEASE_CHANNELS.join('、')}），比如 0.4.0-alpha、0.4.0-alpha.2`,
    );
  }
  const [, major = '', minor = '', patch = '', channel = '', sequence, build] = match;
  if (!isReleaseChannel(channel)) {
    throw new Error(`版本号「${text}」的通道「${channel}」不认识`);
  }
  return {
    major: Number(major),
    minor: Number(minor),
    patch: Number(patch),
    channel,
    sequence: sequence === undefined ? null : Number(sequence),
    build: build ?? null,
  };
}

/** 拼回完整版本号，跟 {@link parseVersion} 互逆。 */
export function formatVersion(version: Version): string {
  const sequence = version.sequence === null ? '' : `.${String(version.sequence)}`;
  const build = version.build === null ? '' : `+${version.build}`;
  return `${String(version.major)}.${String(version.minor)}.${String(version.patch)}-${version.channel}${sequence}${build}`;
}

/**
 * 完整版本号里的三段号（不带通道、序号和构建信息），如 `0.3.1-beta` → `0.3.1`。Mac 包的 Info.plist 只认三段，
 * 打包写进去、装更新前核对下好的包都用它（需求 0225）。
 * @throws 格式不对时
 */
export function coreVersionOf(fullVersion: string): string {
  const { major, minor, patch } = parseVersion(fullVersion);
  return `${String(major)}.${String(minor)}.${String(patch)}`;
}

/** 给源码里的三段号加上通道和构建信息，得到完整版本号。构建时（软件）和加载器（插件）用。 */
export function fullVersionOf(
  coreVersion: string,
  release: { readonly channel: ReleaseChannel; readonly build: string | null },
): string {
  if (!isCoreVersion(coreVersion)) {
    throw new Error(`源码里的版本号「${coreVersion}」只写三段，比如 0.4.0`);
  }
  const build = release.build === null ? '' : `+${release.build}`;
  return `${coreVersion}-${release.channel}${build}`;
}

/**
 * 比两个完整版本号：前一个旧返回负数，新返回正数，一样（只差构建信息）返回 0。先比三段号，再比通道
 * （alpha < beta < release），再比序号（不写的是第一次，最小）；跟 semver 对这种写法的排序一致。
 * @throws 有一个格式不对时
 */
export function compareVersions(first: string, second: string): number {
  const left = parseVersion(first);
  const right = parseVersion(second);
  const order = [
    left.major - right.major,
    left.minor - right.minor,
    left.patch - right.patch,
    RELEASE_CHANNELS.indexOf(left.channel) - RELEASE_CHANNELS.indexOf(right.channel),
    (left.sequence ?? 0) - (right.sequence ?? 0),
  ];
  return order.find((difference) => difference !== 0) ?? 0;
}

/**
 * 构建所在的分支定通道：`alpha`、`beta`、`release` 这三个长期分支原样；需求分支、本机的分支、拿不到分支（`null`，
 * 比如分离的 HEAD）都算 `alpha`。页面构建和 host 启动都用它，同一份代码在哪个分支构建就是哪个通道，合并不用改版本号。
 */
export function releaseChannelOfBranch(branch: string | null): ReleaseChannel {
  if (branch !== null && isReleaseChannel(branch)) {
    return branch;
  }
  return 'alpha';
}
