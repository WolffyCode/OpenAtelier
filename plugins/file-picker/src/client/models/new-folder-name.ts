// 新建文件夹前在界面上先挡一道。Mac、Windows 默认不分大小写，大小写不同的重名交给后台建的时候报：
// 界面要是按不分大小写拦，在 Linux 上就把能建的拦下来了

/** 检查新文件夹名字的结果：能用（去掉首尾空白以后的名字），或者为什么不能用。 */
export type FolderNameCheck =
  | { readonly kind: 'ok'; readonly name: string }
  | { readonly kind: 'empty' }
  | { readonly kind: 'invalid-character' }
  | { readonly kind: 'taken' };

// Mac 的路径里不能有 / 和 :（访达把 : 显示成 /），Windows 不能有 \ 和 :；照效果稿三种都拦
const INVALID_CHARACTER = /[/\\:]/;
// 重名时从「名字 2」开始往后加，跟访达一样
const FIRST_SUFFIX = 2;

function namesOf(existingNames: readonly string[]): ReadonlySet<string> {
  return new Set(existingNames.map((name) => name.normalize('NFC')));
}

/** 新文件夹的默认名字：`baseName` 没人用就是它，不然是「baseName 2」「baseName 3」……里第一个没人用的。 */
export function defaultFolderName(baseName: string, existingNames: readonly string[]): string {
  const taken = namesOf(existingNames);
  if (!taken.has(baseName.normalize('NFC'))) {
    return baseName;
  }
  let suffix = FIRST_SUFFIX;
  while (taken.has(`${baseName} ${String(suffix)}`.normalize('NFC'))) {
    suffix += 1;
  }
  return `${baseName} ${String(suffix)}`;
}

/** 用户打的新文件夹名字能不能用：去掉首尾空白后不能空、不能带 / \ :，不能跟已有的同名（NFC 后完全相同）。 */
export function checkFolderName(typed: string, existingNames: readonly string[]): FolderNameCheck {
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
