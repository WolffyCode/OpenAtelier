import type { PlatformPath } from 'node:path';
import type { FsPlaces, FsTag, Place } from '@openatelier/protocol';
import { mapConcurrently } from './concurrency.ts';
import type { FileSystem } from './directory-snapshot.ts';
import type { FinderSidebar } from './finder-sidebar.ts';

/** 这台 host 是什么系统、主目录在哪；Mac 上还能读访达侧栏的样子（读不到时回 `undefined`）。 */
export interface PlaceSystem {
  readonly platform: NodeJS.Platform;
  readonly path: PlatformPath;
  readonly home: string;
  readonly fileSystem: FileSystem;
  readonly readFinderSidebar?: (() => Promise<FinderSidebar | undefined>) | undefined;
}

/** macOS 上别的盘都挂在这里。 */
export const VOLUMES_DIRECTORY = '/Volumes';
/** macOS 启动盘的默认名字：`/Volumes` 里找不到指向 `/` 的那一项时用它。 */
const DEFAULT_BOOT_VOLUME_NAME = 'Macintosh HD';

const LINUX_MOUNT_DIRECTORIES = ['/media', '/mnt'];
const FIRST_DRIVE_LETTER = 'A'.codePointAt(0) ?? 0;
const DRIVE_LETTER_COUNT = 26;
// 二十几个盘符一起查，慢的（断开的网络盘）不拖住别的
const DRIVE_CONCURRENCY = DRIVE_LETTER_COUNT;
const NEVER = new AbortController().signal;

// 名字照中文系统里访达、资源管理器的叫法（界面设计稿）；文稿在 Windows 上叫文档
const STANDARD_FAVORITES = [
  { name: 'Desktop', label: '桌面', kind: 'desktop' },
  { name: 'Documents', label: '文稿', windowsLabel: '文档', kind: 'documents' },
  { name: 'Downloads', label: '下载', kind: 'downloads' },
] as const;
// 常用的开发目录：在主目录下、存在的才列，名字原样（界面设计稿：Mac 有 ~/Developer 再加一个，Windows 加 Projects）
const DEVELOPMENT_FOLDERS = ['Developer', 'Projects'];
const MAC_APPLICATIONS = '/Applications';
// iCloud 云盘在本机的目录，和访达侧栏里它的标识
const ICLOUD_DRIVE = ['Library', 'Mobile Documents', 'com~apple~CloudDocs'];
const ICLOUD_DRIVE_SPECIAL = 'IsICloudDrive';
const ICLOUD_DRIVE_LABEL = 'iCloud 云盘';
// 云盘提供方（Dropbox、OneDrive……）各占这里的一个目录，访达把它们列在「位置」里
const CLOUD_STORAGE = ['Library', 'CloudStorage'];
// 系统标签的编号对应的颜色（NSWorkspace.fileLabels 的顺序），0 是无色
const LABEL_COLORS: readonly FsTag['color'][] = [
  'none',
  'gray',
  'green',
  'purple',
  'blue',
  'yellow',
  'red',
  'orange',
];

async function isDirectory(path: string, fileSystem: FileSystem): Promise<boolean> {
  try {
    return (await fileSystem.stat(path)).isDirectory();
  } catch {
    // 不存在、读不了的位置不列，原因不重要
    return false;
  }
}

// 访达个人收藏里的一项是哪种：主目录、桌面、文稿、下载、应用程序按路径认，别的是普通文件夹
function kindOfFavorite(path: string, system: PlaceSystem): Place['kind'] {
  if (path === system.home) {
    return 'home';
  }
  if (path === MAC_APPLICATIONS) {
    return 'applications';
  }
  const standard = STANDARD_FAVORITES.find(
    (favorite) => system.path.join(system.home, favorite.name) === path,
  );
  return standard?.kind ?? 'folder';
}

// 访达的个人收藏：照它的顺序和名字，只列存在的文件夹
async function finderFavorites(sidebar: FinderSidebar, system: PlaceSystem): Promise<Place[]> {
  const candidates = sidebar.favorites.map((favorite) => ({
    label: favorite.name === '' ? system.path.basename(favorite.path) : favorite.name,
    path: favorite.path,
    kind: kindOfFavorite(favorite.path, system),
  }));
  const existing = await Promise.all(
    candidates.map((place) => isDirectory(place.path, system.fileSystem)),
  );
  return candidates.filter((_, index) => existing[index]);
}

async function favoritesOf(
  system: PlaceSystem,
  sidebar: FinderSidebar | undefined,
): Promise<Place[]> {
  // 访达那份一项都没有，多半是系统接口没给东西，退回原来那份
  if (sidebar !== undefined && sidebar.favorites.length > 0) {
    return finderFavorites(sidebar, system);
  }
  return standardFavorites(system);
}

async function standardFavorites(system: PlaceSystem): Promise<Place[]> {
  const { home, path, fileSystem } = system;
  const isWindows = system.platform === 'win32';
  const candidates: Place[] = [
    { label: path.basename(home), path: home, kind: 'home' },
    ...STANDARD_FAVORITES.map((favorite) => ({
      label: isWindows && 'windowsLabel' in favorite ? favorite.windowsLabel : favorite.label,
      path: path.join(home, favorite.name),
      kind: favorite.kind,
    })),
    ...DEVELOPMENT_FOLDERS.map((name) => ({
      label: name,
      path: path.join(home, name),
      kind: 'folder' as const,
    })),
  ];
  const existing = await Promise.all(
    candidates.map((place) => isDirectory(place.path, fileSystem)),
  );
  return candidates.filter((_, index) => existing[index]);
}

/** macOS 启动盘的名字：`/Volumes` 里指向 `/` 的那一项（访达在面包屑里这样写根目录）。 */
export async function bootVolumeNameOf(fileSystem: FileSystem): Promise<string> {
  let names: string[];
  try {
    names = await fileSystem.readdir(VOLUMES_DIRECTORY);
  } catch {
    // 读不了 /Volumes 时只能用默认名字
    return DEFAULT_BOOT_VOLUME_NAME;
  }
  for (const name of names) {
    const target = await fileSystem.realpath(`${VOLUMES_DIRECTORY}/${name}`).catch(() => undefined);
    if (target === '/') {
      return name;
    }
  }
  return DEFAULT_BOOT_VOLUME_NAME;
}

async function childDirectories(directory: string, system: PlaceSystem): Promise<Place[]> {
  let names: string[];
  try {
    names = await system.fileSystem.readdir(directory);
  } catch {
    // 没有这个挂载目录就是没有盘挂在这里
    return [];
  }
  const visible = names.filter((name) => !name.startsWith('.'));
  const paths = visible.map((name) => system.path.join(directory, name));
  const isMounted = await Promise.all(paths.map((path) => isDirectory(path, system.fileSystem)));
  return visible.flatMap((name, index) => {
    const path = paths[index];
    return isMounted[index] === true && path !== undefined
      ? [{ label: name, path, kind: 'volume' as const }]
      : [];
  });
}

async function macVolumes(system: PlaceSystem): Promise<Place[]> {
  const bootName = await bootVolumeNameOf(system.fileSystem);
  const mounted = await childDirectories(VOLUMES_DIRECTORY, system);
  const others = mounted.filter((place) => place.label !== bootName);
  return [{ label: bootName, path: '/', kind: 'volume' }, ...others];
}

async function windowsDrives(system: PlaceSystem): Promise<Place[]> {
  const roots = Array.from(
    { length: DRIVE_LETTER_COUNT },
    (_, index) => `${String.fromCodePoint(FIRST_DRIVE_LETTER + index)}:\\`,
  );
  const isPresent = await mapConcurrently(
    roots,
    { concurrency: DRIVE_CONCURRENCY, signal: NEVER },
    (root) => isDirectory(root, system.fileSystem),
  );
  return roots.flatMap((root, index) =>
    isPresent[index] === true
      ? [{ label: root.slice(0, -1), path: root, kind: 'drive' as const }]
      : [],
  );
}

async function linuxVolumes(system: PlaceSystem): Promise<Place[]> {
  const user = system.path.basename(system.home);
  const mountDirectories = [system.path.join('/media', user), ...LINUX_MOUNT_DIRECTORIES];
  const mounted = await Promise.all(
    mountDirectories.map((directory) => childDirectories(directory, system)),
  );
  return [
    { label: '/', path: '/', kind: 'volume' },
    ...mounted.flat().filter((place) => place.label !== user),
  ];
}

async function iCloudDriveOf(
  system: PlaceSystem,
  sidebar: FinderSidebar | undefined,
): Promise<Place[]> {
  const path = system.path.join(system.home, ...ICLOUD_DRIVE);
  const isShown = sidebar?.specials.includes(ICLOUD_DRIVE_SPECIAL) === true;
  if (!isShown || !(await isDirectory(path, system.fileSystem))) {
    return [];
  }
  return [{ label: ICLOUD_DRIVE_LABEL, path, kind: 'cloud' }];
}

async function cloudStorageOf(system: PlaceSystem): Promise<Place[]> {
  const providers = await childDirectories(system.path.join(system.home, ...CLOUD_STORAGE), system);
  return providers.map((place) => ({ ...place, kind: 'cloud' }));
}

// Mac 的位置照访达的顺序：iCloud 云盘、盘、云盘提供方
async function macLocations(
  system: PlaceSystem,
  sidebar: FinderSidebar | undefined,
): Promise<Place[]> {
  const [iCloud, volumes, cloud] = await Promise.all([
    iCloudDriveOf(system, sidebar),
    macVolumes(system),
    cloudStorageOf(system),
  ]);
  return [...iCloud, ...volumes, ...cloud];
}

function locationsOf(system: PlaceSystem, sidebar: FinderSidebar | undefined): Promise<Place[]> {
  if (system.platform === 'darwin') {
    return macLocations(system, sidebar);
  }
  if (system.platform === 'win32') {
    return windowsDrives(system);
  }
  return linuxVolumes(system);
}

// 主目录、桌面、文稿、下载在哪：快捷键和路径框里的 ~ 用，跟左栏里列不列无关；不存在的是 null
async function knownPlacesOf(system: PlaceSystem): Promise<FsPlaces['known']> {
  const pathOf = async (name: string) => {
    const path = system.path.join(system.home, name);
    return (await isDirectory(path, system.fileSystem)) ? path : null;
  };
  const [desktop, documents, downloads] = await Promise.all(
    STANDARD_FAVORITES.map((favorite) => pathOf(favorite.name)),
  );
  return {
    home: system.home,
    desktop: desktop ?? null,
    documents: documents ?? null,
    downloads: downloads ?? null,
  };
}

function tagsOf(sidebar: FinderSidebar | undefined): FsTag[] {
  return (sidebar?.tags ?? []).map((tag) => ({
    name: tag.name,
    color: LABEL_COLORS[tag.labelIndex ?? 0] ?? 'none',
  }));
}

/**
 * 左栏：个人收藏、位置、标签，和主目录、桌面、文稿、下载的路径。Mac 上读得到访达侧栏时个人收藏、标签照它，
 * 位置多 iCloud 云盘和云盘提供方；读不到、别的系统时个人收藏是主目录、桌面、文稿、下载和常用的开发目录
 * （存在的才列），没有标签。
 */
export async function placesOf(system: PlaceSystem): Promise<FsPlaces> {
  const sidebar = system.platform === 'darwin' ? await system.readFinderSidebar?.() : undefined;
  const [favorites, locations, known] = await Promise.all([
    favoritesOf(system, sidebar),
    locationsOf(system, sidebar),
    knownPlacesOf(system),
  ]);
  return { favorites, locations, known, tags: tagsOf(sidebar) };
}
