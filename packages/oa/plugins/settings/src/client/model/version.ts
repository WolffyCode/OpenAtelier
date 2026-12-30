import type { UpdateState } from '@openatelier/contracts-backend'

const channelNames: Record<UpdateState['channel'], string> = { alpha: 'Alpha', beta: 'Beta' }
const UNREADABLE = '读不到版本号'

/** @returns The words under the name of the application. */
export function versionText({ current: { source, version }, channel }: Pick<UpdateState, 'current' | 'channel'>) {
  if (version === null) return UNREADABLE
  if (source === 'source') return version + ' · 源码版'
  return version + ' · ' + channelNames[channel]
}

/** @param isUnavailable - The host was asked in vain. Until it answers nothing is said. */
export function shownVersion(state: UpdateState | undefined, isUnavailable: boolean) {
  if (state) return versionText(state)
  return isUnavailable ? UNREADABLE : ''
}
