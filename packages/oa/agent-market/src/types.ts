/**
 * What windows and the Host tell each other about the market of skills, MCP servers and plugins for agents.
 * @module @openatelier/agent-market/types
 */
import type { LocalizedText } from '@deepseek-ai/dsh-package-manifest'
import type { McpNeed, McpServerId, PluginId, SkillId } from '@openatelier/agent-contracts/extensions'
import type { NewerVersion } from '@openatelier/agent-contracts/host'
import type { QueuedJob } from '@openatelier/plugin-market/types'

/** What a source may give. */
export const MARKET_KINDS = ['skill', 'mcp', 'plugin'] as const
/** One of {@link MARKET_KINDS}. */
export type MarketKind = typeof MARKET_KINDS[number]

/** Anything added on a Host. */
export type AddedId = PluginId | SkillId | McpServerId

/** Why something could not be fetched or added. */
export type MarketFailure =
  /** The other side is out of reach. */
  | 'network'
  /** It answered that there is no such thing, or that it is not for everybody. */
  | 'not-found'
  | 'timeout' | 'too-large' | 'disk-full' | 'permission'
  /** This computer has no Git. */
  | 'no-git'
  /** What came cannot be used. */
  | 'unusable'
  /** Something else of that name is there. */
  | 'name-taken'
  | 'unknown'

/** Where things are fetched from. */
export interface MarketSource {
  readonly id: string
  readonly name: LocalizedText
  readonly url: string
  /** What is fetched from it. */
  readonly kinds: readonly MarketKind[]
  /** One that is off is not listed; what came from it stays. */
  readonly isOn: boolean
  /** The address the application gave it; undefined for one the user added. */
  readonly originalUrl?: string
  /** How many things it has; undefined while that is not known, as of a registry, which does not tell. */
  readonly count?: number
  /** `loading`: read for the first time. `kept`: out of reach, what it said before is shown. `none`: out of reach and never read. */
  readonly state: 'loading' | 'fresh' | 'kept' | 'none'
  /** Why it is out of reach. */
  readonly failure?: MarketFailure
  /** When what is shown was read, in ms. */
  readonly readAt?: number
  /** Changes whenever {@link MarketItem}s of it do. */
  readonly edition: number
}

/** One thing a source has. */
export interface MarketItem {
  readonly sourceId: string
  /** Names it within the source. */
  readonly id: string
  readonly kind: MarketKind
  readonly title: string
  readonly description: string
  /** Who made it, by their own account. */
  readonly author?: string
  /** An `https:` address where its source can be read. */
  readonly page?: string
  readonly version: string
  /** The Host gives its picture. */
  readonly hasIcon: boolean
  /** Of an MCP server: the command it is run with, or the address it is reached at. */
  readonly server?: { readonly type: 'stdio' | 'http' | 'sse'; readonly target: string }
  readonly needs?: readonly McpNeed[]
}

/** One page of what a registry has. */
export interface ServerPage {
  readonly items: readonly MarketItem[]
  /** Where the next page begins; undefined at the end. */
  readonly next?: string
}

/** What is being done about one thing, by {@link jobIdOf} for one that is not added yet, else by its {@link AddedId}. */
export type MarketJob = QueuedJob<'add' | 'update', MarketFailure>

/** How the source of something added stands to it. */
export interface MarketNews {
  readonly id: AddedId
  /** The newer version the source has. */
  readonly version?: string
  /** It does something else than the one in use, so the user looks at it first. */
  readonly newer?: NewerVersion
  /** The source does not have it any more. */
  readonly isGone?: true
}

/** A job that ended well. */
export interface MarketDone {
  readonly sequence: number
  readonly kind: 'add' | 'update'
  readonly id: AddedId
  readonly title: string
}

/** Everything about the market but the things themselves. */
export interface AgentMarketState {
  /** In the user's order. */
  readonly sources: readonly MarketSource[]
  /** Those of the application the user removed. */
  readonly removedSources: readonly { readonly id: string; readonly name: LocalizedText }[]
  readonly isChecking: boolean
  /** When the sources were last looked at, in ms. */
  readonly checkedAt?: number
  readonly jobs: readonly MarketJob[]
  readonly news: readonly MarketNews[]
  readonly lastDone?: MarketDone
}

/** A frame of the followed state: everything at first, then the parts that changed. */
export type AgentMarketFrame =
  | { readonly type: 'baseline'; readonly value: AgentMarketState }
  | { readonly type: 'change'; readonly value: Partial<AgentMarketState> }

/** A source as the user writes it. */
export interface SourceInput {
  /** Absent for a new one. */
  readonly id?: string
  readonly url: string
  readonly kinds: readonly MarketKind[]
  /** The end of the address when empty. */
  readonly name: string
}

/** What became of a source the user wrote. Nothing is kept of one that was not saved. */
export type SourceResult =
  | { readonly kind: 'saved' }
  | { readonly kind: 'known' }
  /** The address is none, is not encrypted, or holds a password. */
  | { readonly kind: 'bad-address' }
  | { readonly kind: 'unreadable'; readonly failure: MarketFailure }
  /** Some of what was to be fetched is not there. */
  | { readonly kind: 'lacks'; readonly missing: readonly MarketKind[]; readonly found: readonly MarketKind[] }

/**
 * Name the job that adds something.
 * @param item - what is added.
 * @returns the job's id.
 */
export function jobIdOf({ sourceId, id }: Pick<MarketItem, 'sourceId' | 'id'>): string {
  return `${sourceId}/${id}`
}
