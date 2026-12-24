/**
 * The list of plugins a source publishes: one JSON file with every plugin, each with all its versions, newest first. The
 * main list is signed; `sequence` rises with every edition, so an old edition is told from the current one.
 * @module
 */
import { z } from 'zod'
import { fitsThisApi } from './api-version.ts'
import { description, drawing, exactVersion, LINES, packageName, requirements, SHORT, text, webAddress } from './manifest.ts'
import { isFetchable } from './download.ts'

const LIST_FORMAT = 1
const MOST_PLUGINS = 5000
const MOST_RELEASES = 500

const fetchable = z.string().max(2000).refine(isFetchable)
const moment = z.iso.datetime({ offset: true })

const release = requirements.extend({
  version: exactVersion,
  publishedAt: moment.optional(),
  notes: z.array(text(SHORT)).max(LINES).default([]),
  size: z.int().positive(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/u),
  url: fetchable,
})

const entry = description.extend({
  id: packageName,
  icon: z.object({ glyph: z.union([z.string().min(1).max(SHORT), drawing]), color: z.string().min(1).max(SHORT) }).optional(),
  source: webAddress.optional(),
  downloads: z.object({ total: z.int().nonnegative(), countedAt: z.string().max(SHORT) }).optional(),
  preview: fetchable.optional(),
  abilities: z.array(text(SHORT)).max(LINES).optional(),
  releases: z.array(release).min(1).max(MOST_RELEASES),
})

const listFile = z.object({
  format: z.literal(LIST_FORMAT),
  sequence: z.int().nonnegative(),
  name: z.string().trim().min(1).max(SHORT),
  plugins: z.array(z.unknown()).max(MOST_PLUGINS),
})

/** One version in a list. */
export type ListedRelease = z.output<typeof release>
/** One plugin in a list. */
export type ListedPlugin = z.output<typeof entry>

/** A list as it was read. */
export interface PluginList {
  readonly sequence: number
  readonly name: string
  readonly plugins: readonly ListedPlugin[]
}

/**
 * Read a list. An entry this version cannot read is left out, so that one new kind of entry does not hide the others.
 * @param content - the text of the file.
 * @param skipped - told about each entry that was left out.
 * @returns the list; undefined when the file is none.
 */
export function readList(content: string, skipped: (reason: string) => void): PluginList | undefined {
  let parsed: unknown
  try {
    parsed = JSON.parse(content)
  } catch (_error) {
    // Not JSON: no list.
    return undefined
  }
  const file = listFile.safeParse(parsed)
  if (!file.success) return undefined
  const plugins = new Map<string, ListedPlugin>()
  for (const candidate of file.data.plugins) {
    const read = entry.safeParse(candidate)
    if (read.success && !plugins.has(read.data.id)) plugins.set(read.data.id, read.data)
    else skipped(read.success ? `${read.data.id} is listed twice` : z.prettifyError(read.error))
  }
  return { sequence: file.data.sequence, name: file.data.name, plugins: [...plugins.values()] }
}

/**
 * The version of a plugin to install here.
 * @param plugin - the plugin.
 * @returns the newest one that works with this application; undefined when none does.
 */
export function offeredRelease({ releases }: ListedPlugin): ListedRelease | undefined {
  return releases.find(({ api }) => fitsThisApi(api))
}
