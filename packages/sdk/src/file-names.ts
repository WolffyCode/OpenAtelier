// 新建、改名、拷出一份时名字的规则（需求 0047 定的，0079 挪进 sdk 给文件选择器和目录树共用），在界面上先挡一道。Mac、Windows 默认不分大小写，大小写不同的重名交给后台做的时候报：
// 界面要是按不分大小写拦，在 Linux 上就把能用的名字拦下来了

/** 检查名字的结果：能用（去掉首尾空白以后的名字），或者为什么不能用。 */
export type EntryNameCheck =
  | { readonly kind: 'ok'; readonly name: string }
  | { readonly kind: 'empty' }
  | { readonly kind: 'invalid-character' }
  | { readonly kind: 'taken' };

/** 起名字要看的：这一项是不是文件夹（文件夹名字里的点不算扩展名），目录里已经有哪些名字。 */
export interface Naming {
  readonly isFolder: boolean;
  readonly existingNames: readonly string[];
}

// Mac 的路径里不能有 / 和 :（访达把 : 显示成 /），Windows 不能有 \ 和 :；照效果稿三种都拦
const INVALID_CHARACTER = /[/\\:]/;
// 重名时从「名字 2」开始往后加，跟访达一样
const FIRST_SUFFIX = 2;
const EXTENSION_MARK = '.';

function namesOf(existingNames: readonly string[]): ReadonlySet<string> {
  return new Set(existingNames.map((name) => name.normalize('NFC')));
}

/**
 * 名字里扩展名以前的那一段有多长：改名时选中它。文件夹、点开头的、没有扩展名的是整个名字。
 */
export function stemLength(name: string, isFolder: boolean): number {
  const dot = isFolder ? -1 : name.lastIndexOf(EXTENSION_MARK);
  return dot > 0 ? dot : name.length;
}

/** `name` 没人用就是它，不然是「名字 2」「名字 3」……里第一个没人用的；文件的数字加在扩展名前面。 */
export function spareName(name: string, naming: Naming): string {
  const taken = namesOf(naming.existingNames);
  if (!taken.has(name.normalize('NFC'))) {
    return name;
  }
  const cut = stemLength(name, naming.isFolder);
  const stem = name.slice(0, cut);
  const extension = name.slice(cut);
  let suffix = FIRST_SUFFIX;
  while (taken.has(`${stem} ${String(suffix)}${extension}`.normalize('NFC'))) {
    suffix += 1;
  }
  return `${stem} ${String(suffix)}${extension}`;
}

/**
 * 在同一个目录里拷出一份叫什么：「名字 副本」，再有就「名字 副本 2」……，跟访达一样。`copyWord` 是当前语言的「副本」。
 */
export function copyName(name: string, naming: Naming & { readonly copyWord: string }): string {
  const cut = stemLength(name, naming.isFolder);
  return spareName(`${name.slice(0, cut)} ${naming.copyWord}${name.slice(cut)}`, naming);
}

/** 用户打的名字能不能用：去掉首尾空白后不能空、不能带 / \ :，不能跟已有的同名（NFC 后完全相同）。 */
export function checkEntryName(typed: string, existingNames: readonly string[]): EntryNameCheck {
  const name = typed.trim();
  if (name === '') {
    return { kind: 'empty' };
  }
  if (INVALID_CHARACTER.test(name)) {
    return { kind: 'invalid-character' };
  }
  if (namesOf(existingNames).has(name.normalize('NFC'))) {
    return { kind: 'taken' };
  }
  return { kind: 'ok', name };
}
