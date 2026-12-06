import { z } from 'zod';
import type { RunSystemCommand } from './system-command.ts';

// Mac 上访达侧栏的样子（需求 0060）。侧栏的列表存在 ~/Library/Application Support/com.apple.sharedfilelist/ 里，
// 直接读要「完全磁盘访问」；经系统的共享列表服务（LSSharedFileList，sharedfilelistd 去读）拿到的就是访达显示的那份，
// 不弹授权。这组接口 10.11 起标了弃用，哪天没了就读不到，调用方退回原来那份。只读，不改访达的任何设置

const OSASCRIPT = '/usr/bin/osascript';
const TIMEOUT_MS = 5000;

// 在 osascript 的 JavaScript 里跑：个人收藏（访达里的顺序、本地化的名字、解析出来的路径）、位置里的特殊项
// （iCloud 云盘、废纸篓这类，只有标识没有路径）、侧栏里的标签和它在系统标签里的编号（自定义标签没有编号）。
// 解析书签时不出界面、不挂载卷（第 2、3 位）
const SCRIPT = `
ObjC.import('Foundation');
ObjC.import('AppKit');
ObjC.import('CoreServices');
function itemsOf(name) {
  const list = $.LSSharedFileListCreate($(), $(name), $());
  if (list.isNil()) return [];
  const snapshot = $.LSSharedFileListCopySnapshot(list, null);
  if (snapshot.isNil()) return [];
  const items = [];
  for (let index = 0; index < snapshot.count; index += 1) items.push(snapshot.objectAtIndex(index));
  return items;
}
function run() {
  ObjC.bindFunction('LSSharedFileListCreate', ['id', ['id', 'id', 'id']]);
  ObjC.bindFunction('LSSharedFileListCopySnapshot', ['id', ['id', 'void *']]);
  ObjC.bindFunction('LSSharedFileListItemCopyDisplayName', ['id', ['id']]);
  ObjC.bindFunction('LSSharedFileListItemCopyResolvedURL', ['id', ['id', 'unsigned int', 'void *']]);
  ObjC.bindFunction('LSSharedFileListItemCopyProperty', ['id', ['id', 'id']]);
  const favorites = [];
  for (const item of itemsOf('com.apple.LSSharedFileList.FavoriteItems')) {
    const url = $.LSSharedFileListItemCopyResolvedURL(item, 6, null);
    if (url.isNil() || ObjC.unwrap(url.scheme) !== 'file') continue;
    const name = $.LSSharedFileListItemCopyDisplayName(item);
    favorites.push({ name: name.isNil() ? '' : ObjC.unwrap(name), path: ObjC.unwrap(url.path) });
  }
  const specials = [];
  for (const item of itemsOf('com.apple.LSSharedFileList.FavoriteVolumes')) {
    const id = $.LSSharedFileListItemCopyProperty(item, $('com.apple.LSSharedFileList.SpecialItemIdentifier'));
    if (!id.isNil()) specials.push(String(ObjC.unwrap(id)).split('.').pop());
  }
  const labels = ObjC.deepUnwrap($.NSWorkspace.sharedWorkspace.fileLabels) || [];
  const finder = $.NSUserDefaults.alloc.initWithSuiteName('com.apple.finder');
  const names = ObjC.deepUnwrap(finder.arrayForKey('FavoriteTagNames')) || [];
  const tags = names
    .filter((name) => typeof name === 'string' && name !== '')
    .map((name) => ({ name, labelIndex: labels.indexOf(name) > 0 ? labels.indexOf(name) : null }));
  return JSON.stringify({ favorites, specials, tags });
}
`;

// 系统标签的编号：1～7（0 是「无」）
const MAX_LABEL_INDEX = 7;

const finderSidebarSchema = z.object({
  favorites: z.array(z.object({ name: z.string(), path: z.string().min(1) })),
  specials: z.array(z.string()),
  tags: z.array(
    z.object({
      name: z.string().min(1),
      labelIndex: z.number().int().min(1).max(MAX_LABEL_INDEX).nullable(),
    }),
  ),
});

/**
 * 访达侧栏的样子：个人收藏（访达里的顺序和名字，路径可能已经不在了）、位置里有哪些特殊项
 * （`IsICloudDrive`、`IsTrash` 这类标识的最后一段）、侧栏里的标签（`labelIndex` 是系统标签的编号，自定义的没有）。
 */
export type FinderSidebar = z.output<typeof finderSidebarSchema>;

/** 系统接口回的那段按白名单解析；不是那个形状就当读不到。 */
export function parseFinderSidebar(stdout: string): FinderSidebar | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    // 不是 JSON：系统接口回了别的东西（比如报错文字），当读不到，调用方退回原来那份
    return undefined;
  }
  const result = finderSidebarSchema.safeParse(parsed);
  return result.success ? result.data : undefined;
}

/** 读这台 Mac 上访达侧栏的样子；读不到（系统接口没了、出错、超时）时是 `undefined`。 */
export async function readFinderSidebar(run: RunSystemCommand): Promise<FinderSidebar | undefined> {
  let stdout: string;
  try {
    ({ stdout } = await run(OSASCRIPT, ['-l', 'JavaScript', '-e', SCRIPT], {
      timeout: TIMEOUT_MS,
    }));
  } catch {
    // 读访达侧栏只是锦上添花：失败、超时都退回原来那份左栏，不让选择器打不开
    return undefined;
  }
  return parseFinderSidebar(stdout);
}
