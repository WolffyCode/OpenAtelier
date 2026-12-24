/** What the page lists: things sources have and things that were added, joined where they are the same. @module */
import type {
  ExtensionState, MarketOrigin, McpNeed, McpServerEntry, PluginContents, PluginEntry, PluginReach, PluginRun, SkillEntry,
} from '@openatelier/agent-contracts/extensions'
import { type AddedId, jobIdOf, type MarketItem, type MarketJob, type MarketKind, type MarketNews } from '../types.ts'

/** What is known of something once it is on this computer. */
export interface AddedThing {
  readonly id: AddedId
  /** What agents call it. */
  readonly name: string
  readonly status: 'ready' | 'invalid' | 'missing'
  readonly problem?: string
  /** Absolute path on the Host of its copy, or of the file a server is written in. */
  readonly keptIn: string
  /** The directory it was copied from. */
  readonly path?: string
  /** That directory holds something else now. */
  readonly hasNewContent: boolean
  /** Of a server: what it still needs to be given. */
  readonly missing: readonly McpNeed[]
  readonly runs: readonly PluginRun[]
  readonly allows: NonNullable<PluginEntry['allows']>
  readonly contents?: PluginContents
  readonly reach?: readonly PluginReach[]
  readonly server?: McpServerEntry
  readonly news?: MarketNews
}

/** One card. */
export interface Thing {
  /** Its job's id while it is added, else that of its row; unique in the page. */
  readonly key: string
  readonly kind: MarketKind
  readonly title: string
  readonly description: string
  readonly sourceId?: string
  /** What the source calls it. */
  readonly entryId?: string
  readonly author?: string
  readonly page?: string
  readonly version: string
  readonly hasIcon: boolean
  /** The source has it now. */
  readonly item?: MarketItem
  readonly added?: AddedThing
}

type Entry = PluginEntry | SkillEntry | McpServerEntry

function fromMarket({ sourceId, entryId, title, description, author, page, version }: MarketOrigin): Omit<Thing, 'key' | 'kind'> {
  return {
    title, description, sourceId, entryId, version, hasIcon: true,
    ...author === undefined ? {} : { author }, ...page === undefined ? {} : { page },
  }
}

/** @param entry - a server added by hand. @returns the command it is run with, or its address. */
export function targetOf({ transport }: Pick<McpServerEntry, 'transport'>): string {
  return transport.type === 'stdio' ? [transport.command, ...transport.args].join(' ') : transport.url
}

function base(kind: MarketKind, entry: Entry, description: string, added: AddedThing): Thing {
  const { id, name, market } = entry
  const version = 'version' in entry ? entry.version ?? '' : ''
  return { key: id, kind, added, ...market === undefined ? { title: name, description, version, hasIcon: false } : fromMarket(market) }
}

function packageThing(kind: 'skill' | 'plugin', entry: PluginEntry | SkillEntry, news: MarketNews | undefined): Thing {
  const { id, name, status, problem, path, directory, hasUpdate, runs, allows = [], description } = entry
  return base(kind, entry, description, {
    id, name, status, runs, allows, keptIn: directory, hasNewContent: hasUpdate === true, missing: [],
    ...problem === undefined ? {} : { problem }, ...path === undefined ? {} : { path }, ...news === undefined ? {} : { news },
    ...'contents' in entry ? { contents: entry.contents, reach: entry.reach } : {},
  })
}

function serverThing(server: McpServerEntry, keptIn: string, news: MarketNews | undefined): Thing {
  const { id, name, needs = [], missing = [], transport } = server
  const kind = transport.type === 'stdio' ? 'command' : 'mcp-server'
  return base('mcp', server, targetOf(server), {
    id, name, status: 'ready', keptIn, hasNewContent: false, server, missing: needs.filter(need => missing.includes(need.name)), allows: [],
    runs: [{ kind, name, command: targetOf(server) }], ...news === undefined ? {} : { news },
  })
}

/**
 * Everything that was added.
 * @param state - what the Host keeps.
 * @param news - what the sources have newer.
 * @returns a thing for each.
 */
export function addedThings({ plugins, skills, mcpServers, places }: ExtensionState, news: readonly MarketNews[]): Thing[] {
  const newsOf = (id: AddedId): MarketNews | undefined => news.find(entry => entry.id === id)
  return [
    ...plugins.map(entry => packageThing('plugin', entry, newsOf(entry.id))), ...skills.map(entry => packageThing('skill', entry, newsOf(entry.id))),
    ...mcpServers.map(entry => serverThing(entry, places.mcp, newsOf(entry.id))),
  ]
}

/**
 * What a source has, with what was added of it.
 * @param items - the source's items.
 * @param added - everything that was added.
 * @returns a thing for each item.
 */
export function listedThings(items: readonly MarketItem[], added: readonly Thing[]): Thing[] {
  return items.map((item): Thing => {
    const { sourceId, id, kind, title, description, author, page, version, hasIcon } = item
    const known = added.find(thing => thing.sourceId === sourceId && thing.entryId === id)?.added
    return {
      key: jobIdOf(item), kind, title, description, sourceId, entryId: id, version, hasIcon, item,
      ...author === undefined ? {} : { author }, ...page === undefined ? {} : { page }, ...known === undefined ? {} : { added: known },
    }
  })
}

/**
 * What is being done about a thing.
 * @param thing - the thing.
 * @param jobs - every job.
 * @returns its job.
 */
export function jobOf({ key, added }: Thing, jobs: ReadonlyMap<string, MarketJob>): MarketJob | undefined {
  return (added === undefined ? undefined : jobs.get(added.id)) ?? jobs.get(key)
}

/** @param job - a job. @returns whether it waits or runs. */
export function isBusy(job: MarketJob | undefined): job is MarketJob {
  return job !== undefined && job.phase !== 'failed'
}

/**
 * Things by what is typed: those whose name has it first.
 * @param things - in their order.
 * @param query - what is typed.
 * @returns those it finds.
 */
export function matching(things: readonly Thing[], query: string): readonly Thing[] {
  const typed = query.trim().toLowerCase()
  if (typed === '') return things
  const inName = (thing: Thing): boolean => thing.title.toLowerCase().includes(typed)
  const found = things.filter(({ title, description, entryId, author }) => (
    [title, description, entryId, author].some(text => text?.toLowerCase().includes(typed))
  ))
  return [...found.filter(inName), ...found.filter(thing => !inName(thing))]
}

/**
 * How soon the user should see something that was added.
 * @param thing - the thing.
 * @param job - what is being done about it.
 * @returns 0 for what went wrong or is under way, 1 for what has something newer, 2 for the others.
 */
export function urgencyOf({ added }: Thing, job: MarketJob | undefined): number {
  if (job !== undefined || added?.status !== 'ready' || added.missing.length > 0) return 0
  return added.news !== undefined || added.hasNewContent ? 1 : 2
}
