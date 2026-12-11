import type { ImportComparison } from '@openatelier/protocol';
import { compareVersions, parseVersion } from '@openatelier/sdk';

/** 一版的版本号和指纹：比的就是这两样。 */
interface VersionStamp {
  readonly version: string;
  readonly fingerprint: string;
}

/** 这个插件在 `installed.json` 里现在用的、上一个；没装是 undefined。 */
interface InstalledVersions {
  readonly current: VersionStamp;
  readonly previous?: VersionStamp | undefined;
}

function isSame(first: VersionStamp | undefined, second: VersionStamp): boolean {
  return first?.version === second.version && first.fingerprint === second.fingerprint;
}

// 三段号一样、通道不同（0.4.0-beta 和 0.4.0-alpha）
function isOtherChannel(first: string, second: string): boolean {
  const left = parseVersion(first);
  const right = parseVersion(second);
  const isSameCore =
    left.major === right.major && left.minor === right.minor && left.patch === right.patch;
  return isSameCore && left.channel !== right.channel;
}

/**
 * 本地导入的包跟这台主机上已有的比（需求 0256「七种比较结果」那张表，业务机制第五稿第 5.2 节），按表上的顺序取第一个成立的。
 * 版本号一样按字符串比（插件仓的目录按它分），新旧按 `compareVersions` 比：只差构建信息的比出来一样大，算升级。
 * @throws 版本号格式不对时（产物清单的 schema 已经守着，到这里不会有）
 */
export function importComparisonOf(
  installed: InstalledVersions | undefined,
  imported: VersionStamp,
): ImportComparison {
  if (installed === undefined) {
    return 'new';
  }
  const { current, previous } = installed;
  if (isSame(current, imported)) {
    return 'installed';
  }
  if (isSame(previous, imported)) {
    return 'previous';
  }
  const isSameNumber =
    current.version === imported.version || previous?.version === imported.version;
  if (isSameNumber) {
    return 'replace';
  }
  if (isOtherChannel(current.version, imported.version)) {
    return 'channel';
  }
  return compareVersions(imported.version, current.version) >= 0 ? 'upgrade' : 'downgrade';
}
