/** 选择器的用法：选一个目录、选一个文件、选多个文件。 */
export type PickMode = 'directory' | 'file' | 'files';

/**
 * 判断能不能选时要用到的一项。`isFolder` 包括指向文件夹的链接；`isBrokenLink` 是指向的东西不在了的链接。
 */
export interface PickCandidate {
  readonly path: string;
  readonly name: string;
  readonly isFolder: boolean;
  readonly isReadable: boolean;
  readonly isBrokenLink: boolean;
}

/** 调用方定的规则：用法、筛哪些扩展名（空的是所有文件）、哪些路径不能选以及为什么。 */
export interface PickRules {
  readonly mode: PickMode;
  readonly extensions: readonly string[];
  readonly disabledReasonOf: (path: string) => string | undefined;
}

/** 主按钮为什么不可点。 */
type PickBlocker =
  | { readonly kind: 'nothing-picked' }
  | { readonly kind: 'unreadable'; readonly name: string }
  | { readonly kind: 'disabled'; readonly name: string; readonly reason: string };

/**
 * 按主按钮会交出去什么。`isCurrentDirectory`：选目录时什么都没选，交出去的是现在这个目录。
 * 有 `blocker` 时主按钮不可点。
 */
export interface PickTarget {
  readonly paths: readonly string[];
  readonly isCurrentDirectory: boolean;
  readonly blocker?: PickBlocker;
}

function extensionOf(name: string): string | undefined {
  const dot = name.lastIndexOf('.');
  // 点开头的名字（.zshrc）整个是名字，没有扩展名
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : undefined;
}

/** 文件名符不符合筛选：按扩展名，不分大小写，筛选里写不写点都行；空的筛选是所有文件。 */
export function matchesExtensions(name: string, extensions: readonly string[]): boolean {
  if (extensions.length === 0) {
    return true;
  }
  const extension = extensionOf(name);
  return extensions.some((each) => each.replace(/^\./, '').toLowerCase() === extension);
}

/**
 * 能不能点中这一项。选目录时只有目录能点中，没权限的也行（看得见原因）；选文件时目录能点中、点开，
 * 文件要读得了、符合筛选。指向的东西不在了的链接都点不中。
 */
export function canClick(candidate: PickCandidate, rules: PickRules): boolean {
  if (candidate.isBrokenLink) {
    return false;
  }
  if (candidate.isFolder) {
    return true;
  }
  return (
    rules.mode !== 'directory' &&
    candidate.isReadable &&
    matchesExtensions(candidate.name, rules.extensions)
  );
}

/** 能不能交出去：选目录时是读得了的目录，选文件时是点得中的文件。调用方标过的照样算，由主按钮拦下。 */
export function canPick(candidate: PickCandidate, rules: PickRules): boolean {
  if (rules.mode === 'directory') {
    return candidate.isFolder && candidate.isReadable && !candidate.isBrokenLink;
  }
  return !candidate.isFolder && canClick(candidate, rules);
}

function blockerOf(picked: readonly PickCandidate[], rules: PickRules): PickBlocker | undefined {
  if (picked.length === 0) {
    return { kind: 'nothing-picked' };
  }
  const unreadable = picked.find((candidate) => !candidate.isReadable);
  if (unreadable !== undefined) {
    return { kind: 'unreadable', name: unreadable.name };
  }
  for (const candidate of picked) {
    const reason = rules.disabledReasonOf(candidate.path);
    if (reason !== undefined) {
      return { kind: 'disabled', name: candidate.name, reason };
    }
  }
  return undefined;
}

function withBlocker(
  target: Omit<PickTarget, 'blocker'>,
  blocker: PickBlocker | undefined,
): PickTarget {
  return blocker === undefined ? target : { ...target, blocker };
}

/**
 * 按主按钮会交出去什么、能不能按。选目录时选中的目录就是它，什么都没选就是现在这个目录；
 * 选文件时只交出选中的里面能交的文件。不能按的原因按先后：没选中 → 没权限读取 → 调用方标的。
 */
export function pickTarget(
  selected: readonly PickCandidate[],
  currentDirectory: PickCandidate,
  rules: PickRules,
): PickTarget {
  if (rules.mode === 'directory') {
    const pickedFolder = selected.find((candidate) => candidate.isFolder);
    const picked = pickedFolder ?? currentDirectory;
    const target = { paths: [picked.path], isCurrentDirectory: pickedFolder === undefined };
    return withBlocker(target, blockerOf([picked], rules));
  }
  const pickedFiles = selected.filter((candidate) => canPick(candidate, rules));
  const target = {
    paths: pickedFiles.map((candidate) => candidate.path),
    isCurrentDirectory: false,
  };
  return withBlocker(target, blockerOf(pickedFiles, rules));
}
