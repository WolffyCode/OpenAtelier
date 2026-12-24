/** Which addresses the market fetches from. @module */

const LOOPBACK_HOSTS = ['127.0.0.1', 'localhost', '[::1]']
const SHORT_REPOSITORY = /^[\w.-]+\/[\w.-]+$/u

function isOwn({ protocol, hostname }: URL): boolean {
  return protocol === 'http:' && LOOPBACK_HOSTS.includes(hostname)
}

/**
 * The address a user means by what they wrote.
 * @param written - an address, or `owner/repository` for one on GitHub.
 * @returns it without what does not matter; undefined when nothing may be fetched from there: only encrypted addresses are
 *   used, this computer itself aside, and none that holds a password.
 */
export function sourceAddress(written: string): string | undefined {
  const text = written.trim()
  const address = SHORT_REPOSITORY.test(text) ? `https://github.com/${text}` : text
  if (!URL.canParse(address)) return undefined
  const url = new URL(address)
  if (url.protocol !== 'https:' && !isOwn(url) || url.username !== '' || url.password !== '') return undefined
  url.hash = ''
  return url.href.replace(/\/+$/u, '')
}

/** A name only this computer or its own network knows, or a bare number. */
function isNearby({ hostname }: URL): boolean {
  return !hostname.includes('.') || /^[\d.]+$|^\[/u.test(hostname)
}

/**
 * Whether something may be fetched from an address a source gives.
 * @param address - the address, which a stranger wrote.
 * @param source - the address of the source. Only it leads to a computer nearby, and there to no other.
 * @returns whether it may.
 */
export function mayFetch(address: string, source: string): boolean {
  const own = sourceAddress(address)
  if (own === undefined || !URL.canParse(source)) return false
  const target = new URL(own)
  return !isNearby(target) || target.hostname === new URL(source).hostname
}

/**
 * An address for the user to open.
 * @param address - what a source gives.
 * @returns it when it is an `https:` one.
 */
export function pageAddress(address: string | undefined): string | undefined {
  if (address === undefined || !URL.canParse(address)) return undefined
  const { protocol, username, href } = new URL(address)
  return protocol === 'https:' && username === '' ? href.replace(/\.git$/u, '') : undefined
}

/**
 * The page of a place in a repository.
 * @param repository - the repository's address.
 * @param commit - the commit.
 * @param path - the place, empty for the whole repository.
 * @returns its page, for the hosts whose pages are known; else that of the repository.
 */
export function pageInRepository(repository: string, commit: string, path: string): string | undefined {
  const page = pageAddress(repository)
  if (page === undefined || path === '' || new URL(page).hostname !== 'github.com') return page
  return `${page}/tree/${commit}/${path}`
}
