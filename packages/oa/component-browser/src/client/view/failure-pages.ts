/**
 * What Chrome says of each reason a page did not load, as its own pages have it (components/error_page/common/localized_error.cc):
 * looked up in Chrome 159 with `chrome://network-error/<number>` and with sites that answer so.
 * @module
 */
import type { BrowserLoadError } from '../../contract.ts'
import type { BrowserLocaleKey } from '../locales.ts'

type KeysUnder<Prefix extends string> = BrowserLocaleKey extends infer Key
  ? Key extends `${Prefix}.${infer Rest}` ? Rest : never
  : never

/**
 * What to try, in a line each; the ones with a link open the details. Chrome has one on cookies too, which explains
 * Chrome's own settings and is plain here.
 */
export type Suggestion = KeysUnder<'failure.try'>
/** The parts of the details, each a title and how to go about it. */
export type Fix = Exclude<KeysUnder<'failure.fix'>, `${string}.how`>

/** One page on why the network or the site gave nothing to show. */
export interface FailurePage {
  readonly title: `failure.title.${KeysUnder<'failure.title'>}`
  readonly reason?: `failure.reason.${KeysUnder<'failure.reason'>}`
  readonly suggestions: readonly Suggestion[]
  readonly fixes: readonly Fix[]
  /** Whether loading again may help. */
  readonly canReload: boolean
  readonly isOffline?: boolean
}

const NOTHING_TO_TRY = { suggestions: [], fixes: [] } as const
const UNREACHABLE = {
  title: 'failure.title.unreachable', suggestions: ['connection', 'proxyFirewall'], fixes: ['connection', 'firewall', 'proxy'], canReload: true,
} as const
const UNAVAILABLE: FailurePage = {
  title: 'failure.title.unreachable', reason: 'failure.reason.unavailable', ...NOTHING_TO_TRY, canReload: false,
}
const TIMED_OUT: FailurePage = { ...UNREACHABLE, reason: 'failure.reason.timeout' }

/** By Chromium's number; every other one is {@link UNAVAILABLE}. */
const NETWORK_PAGES: ReadonlyMap<number, FailurePage> = new Map<number, FailurePage>([
  [-7, TIMED_OUT],
  [-21, { title: 'failure.title.interrupted', reason: 'failure.reason.changed', ...NOTHING_TO_TRY, canReload: true }],
  [-100, { ...UNREACHABLE, reason: 'failure.reason.closed' }],
  [-101, { ...UNREACHABLE, reason: 'failure.reason.reset' }],
  [-102, { ...UNREACHABLE, reason: 'failure.reason.refused' }],
  [-104, { title: 'failure.title.unreachable', reason: 'failure.reason.failed', ...NOTHING_TO_TRY, canReload: true }],
  [-105, {
    ...UNREACHABLE, reason: 'failure.reason.unknown',
    suggestions: ['connection', 'proxyFirewallDns'], fixes: ['connection', 'dns', 'firewall', 'proxy'],
  }],
  [-106, { title: 'failure.title.offline', suggestions: ['cables', 'wifi'], fixes: [], canReload: false, isOffline: true }],
  [-107, { title: 'failure.title.insecure', reason: 'failure.reason.response', ...NOTHING_TO_TRY, canReload: true }],
  [-109, { title: 'failure.title.unreachable', reason: 'failure.reason.unreachable', ...NOTHING_TO_TRY, canReload: true }],
  [-113, { title: 'failure.title.insecure', reason: 'failure.reason.protocol', suggestions: [], fixes: ['protocol'], canReload: false }],
  [-118, TIMED_OUT],
  [-130, {
    title: 'failure.title.offline', reason: 'failure.reason.proxy', suggestions: ['administrator', 'proxy'], fixes: ['proxy'], canReload: false,
  }],
  [-138, {
    title: 'failure.title.blocked', reason: 'failure.reason.firewall',
    suggestions: ['connection', 'firewall'], fixes: ['connection', 'firewall'], canReload: false,
  }],
  [-310, { title: 'failure.title.broken', reason: 'failure.reason.redirects', suggestions: ['cookies'], fixes: [], canReload: true }],
  [-324, { title: 'failure.title.broken', reason: 'failure.reason.empty', ...NOTHING_TO_TRY, canReload: true }],
])

const CANNOT_HANDLE = { title: 'failure.title.broken', reason: 'failure.reason.server', ...NOTHING_TO_TRY } as const
const SERVER_FAILED: FailurePage = { ...CANNOT_HANDLE, canReload: true }

/** By the status a site answered with; every other one is {@link ASK_THE_OWNER}. */
const HTTP_PAGES: ReadonlyMap<number, FailurePage> = new Map<number, FailurePage>([
  [403, { title: 'failure.title.denied', reason: 'failure.reason.denied', ...NOTHING_TO_TRY, canReload: true }],
  [404, { title: 'failure.title.missing', reason: 'failure.reason.missing', ...NOTHING_TO_TRY, canReload: true }],
  [410, { title: 'failure.title.missing', reason: 'failure.reason.gone', ...NOTHING_TO_TRY, canReload: false }],
  [500, SERVER_FAILED],
  [501, { ...CANNOT_HANDLE, canReload: false }],
  [502, SERVER_FAILED],
  [503, SERVER_FAILED],
  [504, { title: 'failure.title.broken', reason: 'failure.reason.timeout', ...NOTHING_TO_TRY, canReload: true }],
])
const ASK_THE_OWNER: FailurePage = { title: 'failure.title.broken', reason: 'failure.reason.owner', ...NOTHING_TO_TRY, canReload: true }

const CRASHED: FailurePage = { title: 'failure.title.crashed', reason: 'failure.reason.crashed', ...NOTHING_TO_TRY, canReload: true }

/**
 * Look up the page for a failure that is not about a certificate.
 * @param error - why there is no page.
 * @returns what is said of it and what it offers.
 */
export function failurePageOf(error: Exclude<BrowserLoadError, { readonly kind: 'certificate' }>): FailurePage {
  switch (error.kind) {
    case 'network': return NETWORK_PAGES.get(error.code) ?? UNAVAILABLE
    case 'http': return HTTP_PAGES.get(error.status) ?? ASK_THE_OWNER
    case 'crashed': return CRASHED
    // The carrier may do better the next time, for all that is known.
    case 'unknown': return { ...UNAVAILABLE, canReload: true }
  }
}
