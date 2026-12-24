/** Brings one plugin or skill of a source to this computer, into a directory it is copied from. @module */
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join, posix } from 'node:path'
import { fieldsIn, type Fields } from '@openatelier/agent-directory/parsing'
import type { MarketOrigin } from '@openatelier/agent-contracts/extensions'
import { MarketError } from './failures.ts'
import { type FetchOptions, isCommit, type Repositories } from './git.ts'
import type { ListedItem } from './listing.ts'
import { present, shortCommit } from './repository-listing.ts'
import { unpack } from './unpack.ts'

const MANIFEST_FILES = ['.claude-plugin/plugin.json', '.codex-plugin/plugin.json'] as const

/** Something brought here. */
export interface Fetched {
  readonly directory: string
  readonly market: MarketOrigin
}

/**
 * Where something added came from.
 * @param sourceId - the source.
 * @param item - the item.
 * @param commit - the commit it was fetched at, for one the source names none of.
 * @returns the origin to keep.
 */
export function originOf(sourceId: string, item: ListedItem, commit = ''): MarketOrigin {
  const { id, title, description, author, page, version, revision } = item
  return {
    sourceId, entryId: id, title, description, version: version === '' ? shortCommit(commit) : version, revision: revision === '' ? commit : revision,
    ...present({ author, page }),
  }
}

/** Gives a plugin what its source says of it and its own manifest does not, so that it can be read by itself. */
async function completeManifest(directory: string, given: Fields): Promise<void> {
  for (const file of MANIFEST_FILES) {
    const text = await readFile(join(directory, file), 'utf8').catch(() => undefined)
    if (text === undefined) continue
    const own = fieldsIn(text)
    const missing = Object.fromEntries(Object.entries(given).filter(([name]) => own[name] === undefined))
    // One that cannot be read stays as it is, and is refused when it is looked into.
    const isToComplete = Object.keys(own).length > 0 && Object.keys(missing).length > 0
    if (isToComplete) await writeFile(join(directory, file), JSON.stringify({ ...own, ...missing }, null, 2))
    return
  }
  const [file] = MANIFEST_FILES
  await mkdir(dirname(join(directory, file)), { recursive: true })
  await writeFile(join(directory, file), JSON.stringify(given, null, 2))
}

/** The name of the directory, which names what gives itself no name. */
function directoryName({ id }: ListedItem): string {
  return posix.basename(id).replaceAll(/[^\p{L}\p{N}._-]+/gu, '-').replace(/^\.+/u, '') || 'package'
}

/** Fetches into directories of its own below one private directory. */
export class Fetching {
  /**
   * @param repositories - reads repositories.
   * @param root - the private directory.
   */
  constructor(private readonly repositories: Repositories, private readonly root: string) {}

  /** Remove what an earlier Host left behind. */
  async clean(): Promise<void> {
    await rm(this.root, { recursive: true, force: true })
  }

  /**
   * Which edition of an item its source has now.
   * @param item - a plugin or skill.
   * @param signal - ends the asking.
   * @returns the item's revision, asked for at its repository when the source does not say.
   */
  async revisionOf({ revision, place }: ListedItem, signal: AbortSignal): Promise<string> {
    if (revision !== '' || place === undefined) return revision
    return this.repositories.head(place.repository, place.ref, signal)
  }

  /**
   * Bring an item here for as long as it is looked at.
   * @param sourceId - its source.
   * @param item - a plugin or skill.
   * @param options - who follows it.
   * @param use - takes it from there.
   * @returns what `use` gave back.
   */
  async bring<T>(sourceId: string, item: ListedItem, options: FetchOptions, use: (fetched: Fetched) => Promise<T>): Promise<T> {
    const { place, manifest } = item
    if (place === undefined) throw new MarketError('unusable', `${item.id} has no files`)
    const given = place.commit
    if (given !== undefined && !isCommit(given)) throw new MarketError('unusable', `${given} is no commit`)
    const commit = given ?? await this.repositories.head(place.repository, place.ref, options.signal)
    const parent = join(this.root, randomUUID())
    const directory = join(parent, directoryName(item))
    try {
      await mkdir(parent, { recursive: true, mode: 0o700 })
      await this.repositories.open(place.repository, commit, options, snapshot => unpack(snapshot, place.path, directory))
      if (item.kind === 'plugin' && manifest !== undefined) await completeManifest(directory, manifest)
      return await use({ directory, market: originOf(sourceId, item, commit) })
    } finally {
      await rm(parent, { recursive: true, force: true })
    }
  }
}
