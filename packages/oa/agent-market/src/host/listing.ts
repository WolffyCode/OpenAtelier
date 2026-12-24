/** What a source has, as it is kept on disk. @module */
import { z } from 'zod'
import { MARKET_KINDS, type MarketItem } from '../types.ts'

const need = z.strictObject({
  name: z.string(), isSecret: z.boolean(), isRequired: z.boolean(), description: z.string().exactOptional(),
  template: z.string().exactOptional(),
})
const item = z.strictObject({
  id: z.string(), kind: z.enum(MARKET_KINDS), title: z.string(), description: z.string(), author: z.string().exactOptional(),
  page: z.string().exactOptional(), version: z.string(),
  /** Changes with the content; empty when only asking the repository tells. */
  revision: z.string(),
  /** Where the content is; absent for a server. */
  place: z.strictObject({
    repository: z.string(), commit: z.string().exactOptional(), ref: z.string().exactOptional(), path: z.string(),
  }).exactOptional(),
  /** What the source says of a plugin besides its own manifest. */
  manifest: z.record(z.string(), z.unknown()).exactOptional(),
  server: z.discriminatedUnion('type', [
    z.strictObject({ type: z.literal('stdio'), command: z.string(), args: z.array(z.string()) }),
    z.strictObject({ type: z.enum(['http', 'sse']), url: z.string() }),
  ]).exactOptional(),
  variables: z.array(z.strictObject({ name: z.string(), value: z.string() })).exactOptional(),
  needs: z.array(need).exactOptional(),
  /** A file of the repository, by its id, or an address. */
  icon: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('file'), path: z.string(), content: z.string() }),
    z.strictObject({ kind: z.literal('address'), url: z.string() }),
  ]).exactOptional(),
})

/** One thing a source has, with where it is. */
export type ListedItem = z.output<typeof item>

/** The file a source's listing is kept in. */
export const listingFile = z.strictObject({
  formatVersion: z.literal(1),
  /** What was read; a listing of something else is not used. */
  url: z.string(), kinds: z.array(z.enum(MARKET_KINDS)),
  readAt: z.number(),
  /** The commit of the repository. */
  commit: z.string().exactOptional(),
  items: z.array(item),
  /** New names of things, null for those that were taken back. */
  renames: z.record(z.string(), z.string().nullable()),
  /** The items are a part, as of a registry, which has too many. */
  isPart: z.boolean(),
})

/** What a source had when it was last read. */
export type Listing = z.output<typeof listingFile>

function targetOf(server: NonNullable<ListedItem['server']>): string {
  return server.type === 'stdio' ? [server.command, ...server.args].join(' ') : server.url
}

/**
 * What windows are told of an item.
 * @param sourceId - its source.
 * @param listed - the item.
 * @returns it without where it is.
 */
export function shownItem(sourceId: string, listed: ListedItem): MarketItem {
  const { id, kind, title, description, author, page, version, server, needs, icon } = listed
  return {
    sourceId, id, kind, title, description, version, hasIcon: icon !== undefined,
    ...author === undefined ? {} : { author }, ...page === undefined ? {} : { page },
    ...needs === undefined || needs.length === 0 ? {} : { needs },
    ...server === undefined ? {} : { server: { type: server.type, target: targetOf(server) } },
  }
}
