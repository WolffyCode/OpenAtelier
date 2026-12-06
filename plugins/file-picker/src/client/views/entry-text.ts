// 一项给人看的样子：种类名、大小、修改日期、图标的样子。种类按扩展名认，照效果稿（V1 不读文件内容）
import { formatMessage, type FsEntry, type Locale } from '@openatelier/sdk';
import type { PickerText } from '../../../i18n/messages.ts';

/** 图标画成哪种：文件夹、图片、Markdown、别的文稿、应用、压缩包、普通文件、指向的东西不在了的链接。 */
export type EntryLook = 'dir' | 'img' | 'md' | 'doc' | 'app' | 'arc' | 'file' | 'bad';

/** 写字要用的：当前语言和它的文案。 */
export interface TextContext {
  readonly text: PickerText;
  readonly locale: Locale;
}

type KindKey = Extract<
  keyof PickerText,
  | 'kindMarkdown'
  | 'kindZip'
  | 'kindArchive'
  | 'kindDiskImage'
  | 'kindWindowsApp'
  | 'kindPdf'
  | 'kindJson'
  | 'kindTypeScript'
  | 'kindText'
>;

const IMAGE_EXTENSIONS: ReadonlySet<string> = new Set([
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'heic',
  'svg',
]);
const FILE_KINDS: Readonly<Record<string, { readonly look: EntryLook; readonly key: KindKey }>> = {
  md: { look: 'md', key: 'kindMarkdown' },
  zip: { look: 'arc', key: 'kindZip' },
  gz: { look: 'arc', key: 'kindArchive' },
  dmg: { look: 'arc', key: 'kindDiskImage' },
  exe: { look: 'arc', key: 'kindWindowsApp' },
  pdf: { look: 'doc', key: 'kindPdf' },
  json: { look: 'doc', key: 'kindJson' },
  ts: { look: 'doc', key: 'kindTypeScript' },
  txt: { look: 'doc', key: 'kindText' },
  log: { look: 'doc', key: 'kindText' },
};

const KILOBYTE = 1024;
const SIZE_UNITS = ['KB', 'MB', 'GB'] as const;

/** 链接指向的、或者它本身是什么：文件夹、应用包、文件，或者指向的东西不在了。 */
function targetOf(entry: FsEntry): 'dir' | 'package' | 'file' | 'missing' {
  if (entry.kind === 'symlink') {
    const target = entry.linkTarget?.kind;
    if (target === 'dir' || target === 'file') {
      return target;
    }
    return 'missing';
  }
  if (entry.kind === 'dir' || entry.kind === 'package') {
    return entry.kind;
  }
  return 'file';
}

/** 扩展名，小写；点开头的名字（.zshrc）没有扩展名。 */
export function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

/** 图标画成哪种。 */
export function entryLook(entry: FsEntry): EntryLook {
  const target = targetOf(entry);
  if (target === 'missing') {
    return 'bad';
  }
  if (target !== 'file') {
    return target === 'dir' ? 'dir' : 'app';
  }
  const extension = extensionOf(entry.name);
  if (IMAGE_EXTENSIONS.has(extension)) {
    return 'img';
  }
  return FILE_KINDS[extension]?.look ?? 'file';
}

function fileKindLabel(name: string, text: PickerText): string {
  const extension = extensionOf(name);
  if (IMAGE_EXTENSIONS.has(extension)) {
    return formatMessage(text.kindImage, { ext: extension.toUpperCase() });
  }
  const known = FILE_KINDS[extension];
  return known === undefined ? text.kindDocument : text[known.key];
}

/** 种类名：文件夹、应用程序、「PNG 图像」……；链接写「链接 → 文件夹」，指向的不在了写「链接（目标不在了）」。 */
export function kindLabel(entry: FsEntry, { text }: TextContext): string {
  const target = targetOf(entry);
  if (target === 'missing') {
    return text.kindBrokenLink;
  }
  const byTarget = {
    dir: text.kindFolder,
    package: text.kindApp,
    file: fileKindLabel(entry.name, text),
  } as const;
  const label = byTarget[target];
  return entry.kind === 'symlink' ? formatMessage(text.kindLink, { kind: label }) : label;
}

/** 大小：文件夹和还不知道的写「—」，不到 1 KB 写字节，往上按 1024 进位、留一位小数（照效果稿）。 */
export function formatSize(entry: FsEntry, { text, locale }: TextContext): string {
  const { size } = entry;
  if (size === undefined || targetOf(entry) === 'dir') {
    return text.noSize;
  }
  if (size < KILOBYTE) {
    return formatMessage(text.sizeBytes, { size: new Intl.NumberFormat(locale).format(size) });
  }
  let value = size / KILOBYTE;
  let unit = 0;
  while (value >= KILOBYTE && unit < SIZE_UNITS.length - 1) {
    value /= KILOBYTE;
    unit += 1;
  }
  const number = new Intl.NumberFormat(locale, {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  }).format(value);
  return `${number} ${SIZE_UNITS[unit] ?? ''}`;
}

function isSameDay(left: Date, right: Date): boolean {
  return left.toDateString() === right.toDateString();
}

const ONE_DAY_MS = 86_400_000;

/** 修改日期：今天、昨天写「今天 09:05」，更早的按语言写日期；还不知道的写「—」。`now` 由视图给。 */
export function formatModified(
  mtime: string | undefined,
  context: TextContext & { readonly now: number },
): string {
  const { text, locale } = context;
  if (mtime === undefined) {
    return text.noSize;
  }
  const modified = new Date(mtime);
  const time = new Intl.DateTimeFormat(locale, {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(modified);
  if (isSameDay(modified, new Date(context.now))) {
    return formatMessage(text.today, { time });
  }
  if (isSameDay(modified, new Date(context.now - ONE_DAY_MS))) {
    return formatMessage(text.yesterday, { time });
  }
  return new Intl.DateTimeFormat(locale, {
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
  }).format(modified);
}

/** 数字按语言分位：「20,000 项」。 */
export function formatCount(count: number, locale: Locale): string {
  return new Intl.NumberFormat(locale).format(count);
}
