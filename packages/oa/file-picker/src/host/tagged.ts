/**
 * The items with a Finder tag. Spotlight finds them, as it does for the Finder, so a disk it does not index has none.
 * @module
 */
import { execFile } from 'node:child_process'
import { stat } from 'node:fs/promises'
import { basename } from 'node:path'
import { promisify } from 'node:util'
import type { FoundItem, TaggedItems } from '../types.ts'

const FINDER_INDEX = '/usr/bin/mdfind'
const ANSWER_WITHIN_MS = 10_000
const ANSWER_MAX_BYTES = 64 * 1024 * 1024
/** How many are listed; the Finder has the rest. */
export const TAGGED_LISTED = 500

/** Asks the index. @param query - in its language. @returns absolute paths. */
export type AskIndex = (query: string) => Promise<readonly string[]>

/**
 * Ask Spotlight.
 * @param query - in its language.
 * @returns absolute paths.
 */
export const askSpotlight: AskIndex = async (query) => {
  const { stdout } = await promisify(execFile)(FINDER_INDEX, ['-0', query], { timeout: ANSWER_WITHIN_MS, maxBuffer: ANSWER_MAX_BYTES })
  return stdout.split('\0').filter(path => path !== '')
}

async function itemAt(path: string): Promise<FoundItem | undefined> {
  // The index is behind the disk: what is gone since is left out.
  const info = await stat(path).catch(() => undefined)
  return info === undefined ? undefined : { name: basename(path), path, isFolder: info.isDirectory() }
}

/**
 * List the items with a tag.
 * @param tag - its name.
 * @param ask - the index.
 * @returns at most {@link TAGGED_LISTED}, folders first and then by name.
 * @throws what the index threw.
 */
export async function taggedItems(tag: string, ask: AskIndex): Promise<TaggedItems> {
  const paths = await ask(`kMDItemUserTags == "${tag.replace(/["\\]/gu, String.raw`\$&`)}"`)
  const found = await Promise.all(paths.slice(0, TAGGED_LISTED).map(itemAt))
  const items = found.filter(item => item !== undefined).toSorted((first, second) =>
    Number(second.isFolder) - Number(first.isFolder) || first.name.localeCompare(second.name, undefined, { numeric: true }))
  return { items, isCut: paths.length > TAGGED_LISTED }
}
