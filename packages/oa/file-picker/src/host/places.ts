/**
 * The folders offered beside the listing. On a Mac they are the Finder's own; elsewhere, and where the Finder does not
 * tell, the home folder, the usual folders in it, and the disks.
 * @module
 */
import { readdir, realpath, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { KnownPlaces, Place, PlaceKind, Places, TagColor } from '../types.ts'
import type { FinderSidebar } from './finder-sidebar.ts'

/** The computer the places are of. */
export interface PlaceSystem {
  readonly platform: NodeJS.Platform
  readonly home: string
  /** The Finder's sidebar, on a Mac that tells. */
  readonly readSidebar: () => Promise<FinderSidebar | undefined>
}

const MAC_VOLUMES = '/Volumes'
/** What a Mac calls its disk until the user names it. */
const MAC_DISK = 'Macintosh HD'
const MAC_APPLICATIONS = '/Applications'
const LINUX_MOUNTS = ['/media', '/mnt'] as const
const DRIVE_LETTERS = Array.from('ABCDEFGHIJKLMNOPQRSTUVWXYZ')
const STANDARD_FOLDERS = [
  { name: 'Desktop', kind: 'desktop' }, { name: 'Documents', kind: 'documents' }, { name: 'Downloads', kind: 'downloads' },
] as const
/** Where many keep their projects; listed when there. */
const PROJECT_FOLDERS = ['Developer', 'Projects'] as const
const ICLOUD_FOLDER = ['Library', 'Mobile Documents', 'com~apple~CloudDocs'] as const
const ICLOUD_SPECIAL = 'IsICloudDrive'
const CLOUD_FOLDERS = ['Library', 'CloudStorage'] as const
/** The system's tag colors by their number. */
const TAG_COLORS: readonly TagColor[] = ['none', 'gray', 'green', 'purple', 'blue', 'yellow', 'red', 'orange']

/** For a question whose failure is the answer no. */
function saysNo(error: unknown): false {
  void error
  return false
}

async function isFolder(path: string): Promise<boolean> {
  return stat(path).then(info => info.isDirectory(), saysNo)
}

async function thoseThere(places: readonly Place[]): Promise<Place[]> {
  const there = await Promise.all(places.map(place => isFolder(place.path)))
  return places.filter((_place, index) => there[index])
}

async function foldersIn(folder: string, kind: PlaceKind): Promise<Place[]> {
  const names = await readdir(folder).catch(saysNo)
  if (names === false) return []
  return thoseThere(names.filter(name => !name.startsWith('.')).map(name => ({ label: name, path: join(folder, name), kind })))
}

function kindOf(path: string, home: string): PlaceKind {
  if (path === home) return 'home'
  if (path === MAC_APPLICATIONS) return 'applications'
  return STANDARD_FOLDERS.find(folder => join(home, folder.name) === path)?.kind ?? 'folder'
}

function favoritesOf({ home }: PlaceSystem, sidebar: FinderSidebar | undefined): Promise<Place[]> {
  if (sidebar !== undefined && sidebar.favorites.length > 0) {
    const favorites = sidebar.favorites.map(({ name, path }) => ({ label: name || basename(path), path, kind: kindOf(path, home) }))
    return thoseThere(favorites)
  }
  return thoseThere([
    { label: basename(home), path: home, kind: 'home' },
    // Named by the browser, in the user's language.
    ...STANDARD_FOLDERS.map(({ name, kind }): Place => ({ label: '', path: join(home, name), kind })),
    ...PROJECT_FOLDERS.map((name): Place => ({ label: name, path: join(home, name), kind: 'folder' })),
  ])
}

async function macLocations(home: string, sidebar: FinderSidebar | undefined): Promise<Place[]> {
  const mounted = await foldersIn(MAC_VOLUMES, 'volume')
  const targets = await Promise.all(mounted.map(place => realpath(place.path).catch(saysNo)))
  const system = mounted.find((_place, index) => targets[index] === '/')
  const cloud = sidebar?.specials.includes(ICLOUD_SPECIAL) === true
    ? await thoseThere([{ label: 'iCloud', path: join(home, ...ICLOUD_FOLDER), kind: 'cloud' }])
    : []
  return [
    ...cloud, { label: system?.label ?? MAC_DISK, path: '/', kind: 'volume' }, ...mounted.filter(place => place !== system),
    ...await foldersIn(join(home, ...CLOUD_FOLDERS), 'cloud'),
  ]
}

async function linuxLocations(home: string): Promise<Place[]> {
  const user = basename(home)
  const mounted = await Promise.all([join(LINUX_MOUNTS[0], user), ...LINUX_MOUNTS].map(folder => foldersIn(folder, 'volume')))
  return [{ label: '/', path: '/', kind: 'volume' }, ...mounted.flat().filter(place => place.label !== user)]
}

function locationsOf({ platform, home }: PlaceSystem, sidebar: FinderSidebar | undefined): Promise<Place[]> {
  if (platform === 'darwin') return macLocations(home, sidebar)
  if (platform === 'win32') {
    return thoseThere(DRIVE_LETTERS.map(letter => ({ label: `${letter}:`, path: `${letter}:\\`, kind: 'volume' })))
  }
  return linuxLocations(home)
}

async function knownOf(home: string): Promise<KnownPlaces> {
  const there = await thoseThere(STANDARD_FOLDERS.map(({ name, kind }) => ({ label: '', path: join(home, name), kind })))
  return { home, ...Object.fromEntries(there.map(({ kind, path }) => [kind, path])) }
}

/**
 * The folders to offer.
 * @param system - the computer.
 * @returns the favorites, the disks, the tags and where the usual folders are; only folders that are there.
 */
export async function placesOf(system: PlaceSystem): Promise<Places> {
  const sidebar = system.platform === 'darwin' ? await system.readSidebar() : undefined
  const [favorites, locations, known] = await Promise.all([
    favoritesOf(system, sidebar), locationsOf(system, sidebar), knownOf(system.home),
  ])
  const tags = (sidebar?.tags ?? []).map(({ name, label }) => ({ name, color: TAG_COLORS[label] ?? 'none' }))
  return { favorites, locations, known, tags }
}
