/** How a host, its link and its computer are put into words. */
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { HostComputer, HostLinkState, HostWay } from '@openatelier/hosts/client/contract'
import type { HostLocaleKey } from './locales.ts'

/** The copy of this package. */
export type HostTranslate = TranslateNS<'oaHost'>

/** The state of a link, by the word for it. */
export const STATE_WORDS = {
  connected: 'connected', starting: 'connecting', reconnecting: 'reconnecting', failed: 'failed',
} as const satisfies Record<HostLinkState, HostLocaleKey>

const BYTES_PER_GB = 2 ** 30
const SYSTEM_NAMES: Readonly<Record<string, string>> = { macos: 'macOS', windows: 'Windows', linux: 'Linux' }

/**
 * Say how a host is reached.
 * @param way - how.
 * @param t - the copy.
 * @returns the kind of connection and the address.
 */
export function wayText(way: HostWay, t: HostTranslate): string {
  switch (way.kind) {
    case 'local': return t('way.local')
    case 'page': return t('way.page', { address: way.address })
    case 'direct': return t('way.direct', { address: `${way.host}:${String(way.port)}` })
    case 'ssh': return t('way.ssh', { address: way.target })
    case 'relay': return t('way.relay', { address: way.relay })
  }
}

/**
 * Say what a computer is: its system, processor, memory and version of OpenAtelier, leaving out what is not known.
 * @param computer - the facts.
 * @returns one line.
 */
export function computerText({ system, systemVersion, processor, memoryBytes, version }: HostComputer): string {
  const memory = memoryBytes === undefined ? undefined : `${String(Math.round(memoryBytes / BYTES_PER_GB))} GB`
  return [
    [SYSTEM_NAMES[system] ?? system, systemVersion].filter(part => part !== undefined).join(' '),
    processor, memory, version === undefined ? undefined : `OpenAtelier ${version}`,
  ].filter(part => part !== undefined).join(' · ')
}
