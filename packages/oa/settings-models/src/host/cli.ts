/** One CLI's model providers, wherever their settings live. */
import { randomBytes } from 'node:crypto'
import type { CliKind, CliPlace, OrganizationPlace, ProviderInput, ProviderSettings } from '../types.ts'

/** What is kept of a CLI's providers. */
export interface ProviderList {
  /** In the order conversations list them. */
  readonly providers: readonly ProviderSettings[]
  /** The one new conversations start on; the one used last when absent. */
  readonly defaultProviderId?: string
}

/** A command with what it is started with. */
export interface Launch {
  readonly line: readonly [string, ...string[]]
  readonly directory: string
  /** With `places`. */
  readonly environment: Readonly<Record<string, string>>
  /** The variables that tell it its folder. */
  readonly places: Readonly<Record<string, string>>
}

/** Reads and changes one CLI's providers. Changes of one CLI come one after another. */
export interface CliProviders {
  readonly kind: CliKind
  /** @returns the providers as they are written now. */
  read(): Promise<ProviderList>
  /**
   * Add a provider, or change one.
   * @param id - the one to change; undefined to add one.
   * @param input - a provider {@link issuesOf} finds nothing wrong with.
   * @returns its id.
   */
  save(id: string | undefined, input: ProviderInput): Promise<string>
  /** @param id - the provider to forget, together with its key. */
  remove(id: string): Promise<void>
  /** Forget everything the user configured of the CLI, with every key no other CLI has. */
  clear(): Promise<void>
  /** @param ids - every provider, in the order conversations list them. */
  order(ids: readonly string[]): Promise<void>
  /**
   * @param id - the provider.
   * @param isOn - whether new conversations are offered it.
   */
  turn(id: string, isOn: boolean): Promise<void>
  /** @param id - the provider new conversations start on; undefined for the one used last. */
  setDefault(id: string | undefined): Promise<void>
  /** Where the CLI is. */
  readonly place: {
    read(): Promise<CliPlace>
    /** @returns the proxy in full, for asking an address the way the CLI would. */
    proxy(): Promise<string | undefined>
    /** @param place - one {@link placeIssues} finds nothing wrong with. */
    save(place: CliPlace): Promise<void>
  }
  /**
   * How a provider would be started as it is filled in.
   * @param id - the provider, whose stored variables are used; undefined for a new one.
   * @param input - as the user has it now.
   * @returns the command, its folder and its variables.
   */
  launchOf(id: string | undefined, input: ProviderInput): Promise<Launch>
  /**
   * Ask the CLI where it keeps an organization; absent for one that has none.
   * @param code - the organization's code.
   * @returns the folder, or why there is none.
   */
  organizationAt?(code: string): Promise<OrganizationPlace>
  /**
   * @param code - the organization's code.
   * @returns the folder the CLI last said it keeps it in, without asking it; undefined when it never did.
   */
  organizationDirectory?(code: string): string | undefined
  /**
   * @param id - a provider.
   * @returns the name of its key; undefined for one without.
   */
  keyNameOf(id: string): string | undefined
  /** @returns the names of the keys its settings hold. */
  keyNames(): readonly string[]
}

/**
 * Make an id for a provider: readable in the settings file, unlike any other's of any CLI, fit for a directory's name, and
 * of the form Paseo wants of its providers' ids, so that each connection can be registered there as one.
 * @param name - what the user calls it.
 * @returns the id.
 */
export function newId(name: string): string {
  const words = name.toLowerCase().replaceAll(/[^a-z0-9]+/g, '-').replaceAll(/^[^a-z]+|-+$/g, '')
  return `${words === '' ? 'provider' : words}-${randomBytes(3).toString('hex')}`
}

/**
 * Sort entries the way the user put them.
 * @param entries - the entries.
 * @param ids - the order; one that is not among them keeps its place behind these.
 * @param idOf - an entry's id.
 * @returns them in that order.
 */
export function sorted<Entry>(entries: readonly Entry[], ids: readonly string[], idOf: (entry: Entry) => string | undefined): Entry[] {
  const place = (entry: Entry): number => {
    const index = ids.indexOf(idOf(entry) ?? '')
    return index < 0 ? ids.length : index
  }
  return entries.toSorted((left, right) => place(left) - place(right))
}

/**
 * Set or leave out fields: one without a value is not written.
 * @param fields - the fields.
 * @returns those with a value.
 */
export function filled(fields: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined))
}
