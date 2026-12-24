/**
 * What a repository offers: the plugins of a Claude or Codex marketplace file, and single skills, which need no list.
 * @module
 */
import { createHash } from 'node:crypto'
import { posix } from 'node:path'
import { parse as parseYaml } from 'yaml'
import { type Fields, fieldsIn, fieldsOf, listOf, textOf } from '@openatelier/agent-directory/parsing'
import type { MarketKind } from '../types.ts'
import { mayFetch, pageAddress, pageInRepository } from './addresses.ts'
import type { Snapshot, TreeFile } from './git.ts'
import type { ListedItem, Listing } from './listing.ts'
import { filesUnder, placeIn } from './unpack.ts'

const MARKETPLACE_FILES = ['.claude-plugin/marketplace.json', '.agents/plugins/marketplace.json']
const MANIFEST_FILES = ['.claude-plugin/plugin.json', '.codex-plugin/plugin.json']
const SKILL_FILE = 'SKILL.md'
const SKILLS_DIRECTORY = 'skills'
const SHORT_COMMIT = 7
const LONGEST_TEXT = 2000
const MOST_ITEMS = 10_000
/** The parts of a plugin its marketplace entry may give in place of its manifest. */
const PARTS = ['skills', 'commands', 'agents', 'hooks', 'mcpServers', 'lspServers', 'outputStyles', 'monitors']
const ICON_TYPES = /\.(?:png|jpe?g|webp|svg|gif)$/iu

/** @param text - words of a stranger. @returns them on one line, at a length a page can take. */
export function shortened(text: string): string {
  const line = text.replaceAll(/\s+/gu, ' ').trim()
  return line.length > LONGEST_TEXT ? `${line.slice(0, LONGEST_TEXT)}…` : line
}

/** @param commit - a commit. @returns how it is shown. */
export function shortCommit(commit: string): string {
  return commit.slice(0, SHORT_COMMIT)
}

function authorOf(given: unknown): string | undefined {
  return textOf(given) ?? textOf(fieldsOf(given).name)
}

type Present<T> = { [K in keyof T]?: Exclude<T[K], undefined> }

/**
 * Leave out what is undefined.
 * @param optional - fields that may be.
 * @returns those that are not.
 */
export function present<T extends object>(optional: T): Present<T> {
  return Object.fromEntries(Object.entries(optional).filter(([, value]) => value !== undefined)) as Present<T>
}

type Place = NonNullable<ListedItem['place']>

/** Where a marketplace entry says its plugin is; undefined when it is nowhere the market can fetch from. */
function placeOf(
  source: unknown, { url, commit, base }: { readonly url: string; readonly commit: string; readonly base: string },
): Place | undefined {
  const { source: kind, path: given, url: address, repo, sha, ref } = typeof source === 'string' ? { source: 'local', path: source } as Fields : fieldsOf(source)
  const path = placeIn(textOf(given) ?? '')
  if (path === undefined) return undefined
  if (kind === 'local') {
    const inside = placeIn(posix.join(base, path))
    return inside === undefined ? undefined : { repository: url, commit, path: inside }
  }
  // `command` would have to be run first, and packages of npm are none of a repository.
  if (kind !== 'url' && kind !== 'git-subdir' && kind !== 'github') return undefined
  const repository = kind === 'github' ? `https://github.com/${String(repo)}` : textOf(address)
  if (repository === undefined || !mayFetch(repository, url)) return undefined
  return { repository, path, ...present({ commit: textOf(sha), ref: textOf(ref) }) }
}

/** The files a listing is made from, read at once. */
class Sheets {
  private readonly byPath: ReadonlyMap<string, TreeFile>
  private contents: ReadonlyMap<string, Uint8Array> = new Map()

  constructor(private readonly snapshot: Snapshot) {
    this.byPath = new Map(snapshot.files.filter(({ kind }) => kind !== 'link').map(file => [file.path, file]))
  }

  has(path: string): boolean {
    return this.byPath.has(path)
  }

  oidOf(path: string): string | undefined {
    return this.byPath.get(path)?.oid
  }

  async fetch(paths: readonly string[]): Promise<void> {
    this.contents = new Map([...this.contents, ...await this.snapshot.read(paths.flatMap(path => this.oidOf(path) ?? []))])
  }

  text(path: string): string | undefined {
    const content = this.contents.get(this.oidOf(path) ?? '')
    return content === undefined ? undefined : Buffer.from(content).toString('utf8')
  }
}

/** A file's identity stands for the content of what is in a place: the same files give the same revision. */
function revisionOf(files: readonly TreeFile[]): string {
  return files.map(({ path, oid, kind }) => `${path} ${oid} ${kind}`).join('\n')
}

function hashed(text: string): string {
  return createHash('sha256').update(text).digest('hex')
}

/** Whether agents can use anything in a plugin; some of Codex only link an account of ChatGPT. */
function isOfUse(files: readonly TreeFile[], manifest: Fields, isCodex: boolean): boolean {
  if (!isCodex) return true
  const hasPart = files.some(({ path }) => path.endsWith(`/${SKILL_FILE}`) || /^(?:commands|agents)\/.*\.md$/u.test(path) || /^hooks(?:\/hooks)?\.json$/u.test(path))
  return hasPart || manifest.mcpServers !== undefined || manifest.hooks !== undefined
}

interface Entry { readonly name: string; readonly fields: Fields; readonly place: Place }

function pluginOf({ name, fields, place }: Entry, url: string, snapshot: Snapshot, sheets: Sheets): ListedItem | undefined {
  const isHere = place.repository === url && place.commit === snapshot.commit
  const file = isHere ? MANIFEST_FILES.map(path => posix.join(place.path, path)).find(path => sheets.has(path)) : undefined
  const manifest = fieldsIn(sheets.text(file ?? '') ?? '')
  const files = isHere ? filesUnder(snapshot.files, place.path) : []
  if (isHere && (files.length === 0 || !isOfUse(files, manifest, file?.endsWith(MANIFEST_FILES[1] ?? '') === true))) return undefined
  const looks = fieldsOf(manifest.interface)
  const iconPath = textOf(looks.logo) ?? textOf(looks.composerIcon)
  const icon = isHere && iconPath !== undefined && ICON_TYPES.test(iconPath) ? placeIn(posix.join(place.path, iconPath)) : undefined
  const content = icon === undefined ? undefined : sheets.oidOf(icon)
  const version = textOf(fields.version) ?? textOf(manifest.version) ?? shortCommit(place.commit ?? '')
  const extra = Object.fromEntries(PARTS.flatMap(part => (fields[part] === undefined ? [] : [[part, fields[part]]])))
  const describedAs = [fields.description, looks.shortDescription, manifest.description].map(textOf).find(text => text !== undefined)
  return {
    id: name, kind: 'plugin', version,
    title: shortened(textOf(fields.displayName) ?? textOf(fieldsOf(fields.interface).displayName) ?? textOf(looks.displayName) ?? name),
    description: shortened(describedAs ?? ''),
    revision: isHere ? hashed(revisionOf(files) + JSON.stringify(extra)) : place.commit ?? '', place,
    manifest: { name, description: textOf(fields.description) ?? '', ...present({ version: textOf(fields.version) }), ...extra },
    ...present({
      author: authorOf(fields.author) ?? authorOf(manifest.author) ?? textOf(looks.developerName),
      page: pageInRepository(place.repository, place.commit ?? 'HEAD', place.path) ?? pageAddress(textOf(fields.homepage)),
      icon: icon === undefined || content === undefined ? undefined : { kind: 'file' as const, path: icon, content },
    }),
  }
}

/** Where the skills of a repository are: below its directories called `skills` when it has any, else anywhere. */
function skillPlaces(files: readonly TreeFile[]): string[] {
  const all = files.filter(({ path, kind }) => kind !== 'link' && posix.basename(path) === SKILL_FILE).map(({ path }) => posix.dirname(path))
  const inside = all.filter(place => `/${place}/`.includes(`/${SKILLS_DIRECTORY}/`))
  return (inside.length > 0 ? inside : all).map(place => (place === '.' ? '' : place))
}

function headOf(text: string): Fields {
  const head = /^---\r?\n(.*?)\r?\n---(?:\r?\n|$)/su.exec(text)?.[1]
  if (head === undefined) return {}
  try {
    return fieldsOf(parseYaml(head))
  } catch {
    // Agents read such a file without its fields.
    return {}
  }
}

function skillOf(place: string, url: string, { commit, files }: Snapshot, sheets: Sheets): ListedItem {
  const { name, description, metadata } = headOf(sheets.text(posix.join(place, SKILL_FILE)) ?? '')
  const own = fieldsOf(metadata)
  const repositoryName = url.split('/').at(-1)?.replace(/\.git$/u, '') ?? 'skill'
  return {
    id: place === '' ? repositoryName : place, kind: 'skill', title: shortened(textOf(name) ?? (posix.basename(place) || repositoryName)),
    description: shortened(textOf(description) ?? ''), version: textOf(own.version) ?? shortCommit(commit),
    revision: hashed(revisionOf(filesUnder(files, place))), place: { repository: url, commit, path: place },
    ...present({ author: authorOf(own.author), page: pageInRepository(url, commit, place) }),
  }
}

/** Reads the marketplace files of a repository; an entry of the first one counts before one of that name in the other. */
async function entriesOf(url: string, snapshot: Snapshot, sheets: Sheets): Promise<{ entries: Entry[]; renames: Listing['renames'] }> {
  await sheets.fetch(MARKETPLACE_FILES)
  const entries = new Map<string, Entry>()
  const renames: Listing['renames'] = {}
  for (const file of MARKETPLACE_FILES) {
    const marketplace = fieldsIn(sheets.text(file) ?? '')
    const base = placeIn(textOf(fieldsOf(marketplace.metadata).pluginRoot) ?? '') ?? ''
    for (const fields of listOf(marketplace.plugins).map(fieldsOf).slice(0, MOST_ITEMS)) {
      const name = textOf(fields.name)
      const place = placeOf(fields.source, { url, commit: snapshot.commit, base })
      const isOffered = (textOf(fieldsOf(fields.policy).installation) ?? 'AVAILABLE') === 'AVAILABLE'
      if (name !== undefined && place !== undefined && isOffered && !entries.has(name)) entries.set(name, { name, fields, place })
    }
    for (const [name, next] of Object.entries(fieldsOf(marketplace.renames))) renames[name] = textOf(next) ?? null
  }
  return { entries: [...entries.values()], renames }
}

/** What a repository has of what was asked for. */
export type RepositoryListing = Pick<Listing, 'items' | 'renames'>

/**
 * List what a repository offers.
 * @param url - its address.
 * @param snapshot - the commit to read.
 * @param kinds - what is wanted.
 * @returns the plugins in the order of their list, then the skills by name.
 */
export async function listRepository(url: string, snapshot: Snapshot, kinds: readonly MarketKind[]): Promise<RepositoryListing> {
  const sheets = new Sheets(snapshot)
  const { entries, renames } = kinds.includes('plugin') ? await entriesOf(url, snapshot, sheets) : { entries: [], renames: {} }
  const places = kinds.includes('skill') ? skillPlaces(snapshot.files).slice(0, MOST_ITEMS) : []
  const here = entries.filter(({ place }) => place.repository === url)
  const manifests = here.flatMap(({ place }) => MANIFEST_FILES.map(path => posix.join(place.path, path)))
  await sheets.fetch([...manifests, ...places.map(place => posix.join(place, SKILL_FILE))])
  const plugins = entries.flatMap(entry => pluginOf(entry, url, snapshot, sheets) ?? [])
  const skills = places.map(place => skillOf(place, url, snapshot, sheets)).sort((a, b) => a.title.localeCompare(b.title, 'en'))
  return { items: [...plugins, ...skills], renames }
}
