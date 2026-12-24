/**
 * MCP servers of a registry with the interface of the official one (`/v0.1/servers`). It is asked page by page, as it has
 * tens of thousands.
 * @module
 */
import { type Fields, fieldsIn, fieldsOf, listOf, textOf } from '@openatelier/agent-directory/parsing'
import { download } from '@openatelier/plugin-market/host/download'
import type { McpNeed } from '@openatelier/agent-contracts/extensions'
import { mayFetch, pageAddress } from './addresses.ts'
import { MarketError } from './failures.ts'
import type { ListedItem } from './listing.ts'
import { present, shortened } from './repository-listing.ts'

const PAGE_SIZE = 50
/** So many pages are asked for at once when what they hold cannot be used here. */
const MOST_PAGES = 4
const LARGEST_PAGE = 8 * 1024 * 1024
/** A place for a value in an address or argument, such as `{region}`. */
const SLOT = /\{([^{}]+)\}/gu

/** A registry and how long to wait for it. */
export interface RegistryOptions {
  readonly url: string
  readonly stallTimeoutMs: number
  readonly signal: AbortSignal
}

/** A page of a registry. */
export interface RegistryPage {
  readonly items: ListedItem[]
  /** Where the next one begins; undefined at the end. */
  readonly next?: string
}

async function ask(
  { url, stallTimeoutMs, signal }: RegistryOptions, path: string, query: Readonly<Record<string, string>>,
): Promise<Fields> {
  const address = `${url}/v0.1/${path}?${new URLSearchParams(query).toString()}`
  const bytes = await download(address, { limit: LARGEST_PAGE, stallTimeoutMs, signal })
  return fieldsIn(Buffer.from(bytes).toString('utf8'))
}

/** An argument or value with its places filled in from their defaults; undefined when one has none. */
function settled(text: string, variables: unknown): string | undefined {
  const usualOf = (name: string): string | undefined => {
    const { value, default: usual } = fieldsOf(fieldsOf(variables)[name])
    return textOf(value) ?? textOf(usual)
  }
  const isSettled = [...text.matchAll(SLOT)].every(([, name = '']) => usualOf(name) !== undefined)
  return isSettled ? text.replace(SLOT, (_whole, name: string) => usualOf(name) ?? '') : undefined
}

/** The arguments a package is run with; undefined when one of them only the user could give. */
function argumentsOf(declared: unknown): string[] | undefined {
  const words: string[] = []
  for (const argument of listOf(declared).map(fieldsOf)) {
    const { type, name, isRequired, variables } = argument
    const given = textOf(argument.value) ?? textOf(argument.default)
    const value = given === undefined ? undefined : settled(given, variables)
    if (value === undefined) {
      if (isRequired === true) return undefined
      continue
    }
    if (type === 'named') words.push(String(name))
    words.push(value)
  }
  return words
}

interface Wanted { readonly variables: { name: string; value: string }[]; readonly needs: McpNeed[] }

/** Splits declared variables or headers into those the registry knows the value of and those the user has to give. */
function wantedOf(declared: unknown, isRequiredBy: (field: Fields) => boolean): Wanted | undefined {
  const variables: Wanted['variables'] = []
  const needs: McpNeed[] = []
  for (const field of listOf(declared).map(fieldsOf)) {
    const name = textOf(field.name)
    if (name === undefined) return undefined
    const given = textOf(field.value) ?? textOf(field.default)
    const value = given === undefined ? undefined : settled(given, field.variables)
    if (value !== undefined) {
      variables.push({ name, value })
      continue
    }
    const slots = [...(given ?? '').matchAll(SLOT)]
    // Only one value is asked for each.
    if (slots.length > 1) return undefined
    const [slot] = slots
    const asked = fieldsOf(fieldsOf(field.variables)[slot?.[1] ?? ''])
    needs.push({
      name, isSecret: field.isSecret === true || asked.isSecret === true, isRequired: isRequiredBy(field) || asked.isRequired === true,
      ...present({
        description: textOf(field.description) ?? textOf(asked.description),
        template: slot === undefined || given === undefined ? undefined : given.replace(slot[0], () => '{}'),
      }),
    })
  }
  return { variables, needs }
}

type Reached = Pick<ListedItem, 'server' | 'variables' | 'needs'>

/** The programs that fetch a package of each kind and run it, always the version the registry names. */
const RUNNERS: Readonly<Record<string, (identifier: string, version: string) => string[]>> = {
  npm: (identifier, version) => ['npx', '-y', version === '' ? identifier : `${identifier}@${version}`],
  pypi: (identifier, version) => ['uvx', version === '' ? identifier : `${identifier}@${version}`],
  nuget: (identifier, version) => ['dnx', version === '' ? identifier : `${identifier}@${version}`, '--yes'],
}

function packageOf(declared: Fields): Reached | undefined {
  const runner = RUNNERS[String(declared.registryType)]
  const identifier = textOf(declared.identifier)
  const isStdio = fieldsOf(declared.transport).type === 'stdio'
  const before = argumentsOf(declared.runtimeArguments)
  const after = argumentsOf(declared.packageArguments)
  const wanted = wantedOf(declared.environmentVariables, ({ isRequired }) => isRequired === true)
  // An identifier that looks like an option would be one to the program that fetches it.
  if (runner === undefined || identifier === undefined || identifier.startsWith('-') || !isStdio || !before || !after || !wanted) return undefined
  const [command = '', ...fetching] = runner(identifier, textOf(declared.version) ?? '')
  return { ...wanted, server: { type: 'stdio', command, args: [...before, ...fetching, ...after] } }
}

function remoteOf(declared: Fields): Reached | undefined {
  const type = declared.type === 'sse' ? 'sse' : 'http'
  const url = settled(textOf(declared.url) ?? '', declared.variables)
  // A server that names a secret header answers nobody without it, whether it says so or not.
  const wanted = wantedOf(declared.headers, ({ isRequired, isSecret }) => (isRequired ?? isSecret) === true)
  if (url === undefined || !/^https:\/\//u.test(url) || !URL.canParse(url) || !wanted) return undefined
  return { ...wanted, server: { type, url } }
}

/**
 * Read a server as a registry gives it.
 * @param answer - one of its entries.
 * @returns how it is run or reached; undefined for one this Host cannot use, or that was taken back.
 */
export function serverOf(answer: unknown): ListedItem | undefined {
  const { server: given, _meta: meta } = fieldsOf(answer)
  const server = fieldsOf(given)
  const id = textOf(server.name)
  const { status } = fieldsOf(fieldsOf(meta)['io.modelcontextprotocol.registry/official'])
  if (id === undefined || status === 'deleted') return undefined
  const reached = listOf(server.packages).map(fieldsOf).map(packageOf).find(found => found !== undefined)
    ?? listOf(server.remotes).map(fieldsOf).map(remoteOf).find(found => found !== undefined)
  if (reached === undefined) return undefined
  const version = textOf(server.version) ?? ''
  const icon = listOf(server.icons).map(fieldsOf).map(({ src }) => textOf(src)).find(src => src?.startsWith('https://'))
  return {
    id, kind: 'mcp', title: shortened(textOf(server.title) ?? id.split('/').at(-1) ?? id), description: shortened(textOf(server.description) ?? ''),
    version, revision: version === '' ? JSON.stringify(reached.server) : version, ...reached,
    ...present({
      page: pageAddress(textOf(fieldsOf(server.repository).url)) ?? pageAddress(textOf(server.websiteUrl)),
      icon: icon === undefined ? undefined : { kind: 'address' as const, url: icon },
    }),
  }
}

/**
 * Ask a registry for servers.
 * @param options - the registry.
 * @param search - a part of their names, empty for all.
 * @param from - where the page begins; from the first one when undefined.
 * @returns those that can be used here.
 * @throws a {@link MarketError} when it is no registry.
 */
export async function registryPage(options: RegistryOptions, search: string, from?: string): Promise<RegistryPage> {
  const items: ListedItem[] = []
  let cursor = from
  for (let asked = 0; asked < MOST_PAGES; asked++) {
    const answer = await ask(options, 'servers', {
      limit: String(PAGE_SIZE), version: 'latest', ...search === '' ? {} : { search }, ...cursor === undefined ? {} : { cursor },
    })
    if (!Array.isArray(answer.servers)) throw new MarketError('unusable', `${options.url} is no registry of MCP servers`)
    items.push(...listOf(answer.servers).flatMap(entry => serverOf(entry) ?? []))
    cursor = textOf(fieldsOf(answer.metadata).nextCursor)
    if (cursor === undefined || items.length >= PAGE_SIZE / 2) break
  }
  return { items, ...cursor === undefined ? {} : { next: cursor } }
}

/**
 * Ask a registry for one server.
 * @param options - the registry.
 * @param id - its name there.
 * @param version - the version; the newest when undefined.
 * @returns it; undefined when it cannot be used any more.
 */
export async function registryServer(options: RegistryOptions, id: string, version = 'latest'): Promise<ListedItem | undefined> {
  return serverOf(await ask(options, `servers/${encodeURIComponent(id)}/versions/${encodeURIComponent(version)}`, {}))
}

/** @param options - the registry. @param icon - an address it gives. @returns whether the picture may be fetched. */
export function mayShow({ url }: Pick<RegistryOptions, 'url'>, icon: string): boolean {
  return mayFetch(icon, url)
}
