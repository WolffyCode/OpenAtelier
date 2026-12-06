import type { PlatformPath } from 'node:path';
import { invalidArgument } from './fs-errors.ts';

/**
 * 一台 host 怎么拆路径。界面从不自己解析分隔符：面包屑、上一级都由 host 按这里的规则算好给出，
 * 所以 Windows 的盘符、网络路径跟 macOS 的卷一样能用。
 */
export interface PathRules {
  /** 这台 host 的路径规则：`node:path` 的 `posix` 或 `win32`。 */
  readonly path: PlatformPath;
  /** macOS 的启动盘名：根目录 `/` 在面包屑里写成它（访达的做法）。别的系统不给，根目录写成 `/`。 */
  readonly rootVolumeName?: string;
  /** macOS 上别的盘都挂在这个目录下，面包屑从盘名开始（访达的做法）。别的系统不给。 */
  readonly volumesDirectory?: string;
}

/** 面包屑的一段：显示的名字，和点它去哪。 */
export interface PathSegment {
  readonly label: string;
  readonly path: string;
}

/**
 * 去掉多余的分隔符和末尾的分隔符（根目录除外）。
 * @throws `RemoteError`（`INVALID_INPUT`）：不是绝对路径时。文件服务只收绝对路径，`~` 只在 `suggest` 里认
 */
export function normalizeAbsolutePath(target: string, rules: PathRules): string {
  const { path } = rules;
  if (!path.isAbsolute(target)) {
    throw invalidArgument(`要绝对路径：${target}`);
  }
  const normalized = path.normalize(target);
  const { root } = path.parse(normalized);
  if (normalized === root) {
    return normalized;
  }
  return normalized.endsWith(path.sep) ? normalized.slice(0, -path.sep.length) : normalized;
}

// Windows 的根是 `C:\` 或 `\\服务器\共享\`，显示时去掉末尾的分隔符
function rootLabel(root: string, rules: PathRules): string {
  if (rules.rootVolumeName !== undefined) {
    return rules.rootVolumeName;
  }
  const isBareSeparator = root === rules.path.sep;
  if (isBareSeparator) {
    return root;
  }
  return root.endsWith(rules.path.sep) ? root.slice(0, -rules.path.sep.length) : root;
}

// 在 `/Volumes` 下某块盘里的路径：返回这块盘的路径和名字
function volumeOf(
  normalized: string,
  rules: PathRules,
): { readonly path: string; readonly name: string } | undefined {
  const { volumesDirectory, path } = rules;
  if (volumesDirectory === undefined) {
    return undefined;
  }
  const relative = path.relative(volumesDirectory, normalized);
  const isInsideVolumes =
    relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
  if (!isInsideVolumes) {
    return undefined;
  }
  const [name] = relative.split(path.sep);
  if (name === undefined) {
    return undefined;
  }
  return { path: path.join(volumesDirectory, name), name };
}

/**
 * 面包屑：从根（或者所在的盘）到 `target` 的每一段。
 * @throws `RemoteError`（`INVALID_INPUT`）：不是绝对路径时
 */
export function segmentsOf(target: string, rules: PathRules): PathSegment[] {
  const { path } = rules;
  const normalized = normalizeAbsolutePath(target, rules);
  const volume = volumeOf(normalized, rules);
  const start =
    volume === undefined
      ? { label: rootLabel(path.parse(normalized).root, rules), path: path.parse(normalized).root }
      : { label: volume.name, path: volume.path };
  const segments: PathSegment[] = [start];
  const rest = path.relative(start.path, normalized);
  let current = start.path;
  for (const name of rest.split(path.sep).filter((part) => part !== '')) {
    current = path.join(current, name);
    segments.push({ label: name, path: current });
  }
  return segments;
}

/**
 * 上一级目录；已经是根时为 `null`。
 * @throws `RemoteError`（`INVALID_INPUT`）：不是绝对路径时
 */
export function parentOf(target: string, rules: PathRules): string | null {
  const normalized = normalizeAbsolutePath(target, rules);
  const parent = rules.path.dirname(normalized);
  return parent === normalized ? null : parent;
}
