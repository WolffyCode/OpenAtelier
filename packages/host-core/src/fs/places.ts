import type { PlatformPath } from 'node:path';
import type { Place } from '@openatelier/protocol';
import { mapConcurrently } from './concurrency.ts';
import type { FileSystem } from './directory-snapshot.ts';

/** 这台 host 是什么系统、主目录在哪。 */
export interface PlaceSystem {
  readonly platform: NodeJS.Platform;
  readonly path: PlatformPath;
  readonly home: string;
  readonly fileSystem: FileSystem;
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

async function isDirectory(path: string, fileSystem: FileSystem): Promise<boolean> {
  try {
    return (await fileSystem.stat(path)).isDirectory();
  } catch {
    // 不存在、读不了的位置不列，原因不重要
    return false;
  }
}

async function favoritesOf(system: PlaceSystem): Promise<Place[]> {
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

function locationsOf(system: PlaceSystem): Promise<Place[]> {
  if (system.platform === 'darwin') {
    return macVolumes(system);
  }
  if (system.platform === 'win32') {
    return windowsDrives(system);
  }
  return linuxVolumes(system);
}

/** 左栏的个人收藏（主目录、桌面、文稿、下载和常用的开发目录，存在的才列）和磁盘。 */
export async function placesOf(
  system: PlaceSystem,
): Promise<{ readonly favorites: Place[]; readonly locations: Place[] }> {
  const [favorites, locations] = await Promise.all([favoritesOf(system), locationsOf(system)]);
  return { favorites, locations };
}
