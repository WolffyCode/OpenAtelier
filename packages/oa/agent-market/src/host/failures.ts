/** Why something was not fetched or added, in the few kinds the page has words for. @module */
import { withoutKeys } from '@openatelier/agent-directory/parsing'
import { HarnessError } from '@deepseek-ai/dsh-error'
import type { MarketFailure } from '../types.ts'

/** Something of the market did not work, with a reason to show. */
export const OA_AGENT_MARKET_FAILED = 'OA_AGENT_MARKET_FAILED'
/** The deployment gives no folder for the application's data. */
export const OA_AGENT_MARKET_NO_DATA_ROOT = 'OA_AGENT_MARKET_NO_DATA_ROOT'
/** The deployment names a source that cannot be one. */
export const OA_AGENT_MARKET_BAD_SOURCE = 'OA_AGENT_MARKET_BAD_SOURCE'
/** What is kept on disk cannot be read, and is left as it is. */
export const OA_AGENT_MARKET_DAMAGED = 'OA_AGENT_MARKET_DAMAGED'

/** A step that ended with a reason to show. */
export class MarketError extends HarnessError {
  readonly detail: string

  /**
   * @param failure - the kind of reason.
   * @param detail - what the step said; keys and passwords in it are hidden.
   */
  constructor(readonly failure: MarketFailure, detail: string) {
    const shown = withoutKeys(detail)
    super(shown, OA_AGENT_MARKET_FAILED)
    this.detail = shown
  }
}

const OF_DOWNLOAD: Readonly<Record<string, MarketFailure>> = {
  OA_PLUGIN_DOWNLOAD_REFUSED: 'not-found', OA_PLUGIN_DOWNLOAD_STALLED: 'timeout', OA_PLUGIN_DOWNLOAD_TOO_LARGE: 'too-large',
}
const OF_SYSTEM: Readonly<Record<string, MarketFailure>> = {
  ENOSPC: 'disk-full', EDQUOT: 'disk-full', EACCES: 'permission', EPERM: 'permission', EROFS: 'permission',
}

/**
 * The reason to show for whatever ended a step.
 * @param error - what was thrown.
 * @returns the reason.
 */
export function failureOf(error: unknown): MarketError {
  if (error instanceof MarketError) return error
  const detail = error instanceof Error ? error.message : String(error)
  const code = error instanceof Error && 'code' in error ? String(error.code) : ''
  // What `fetch` throws when the other side is out of reach is a bare TypeError.
  return new MarketError(OF_DOWNLOAD[code] ?? OF_SYSTEM[code] ?? (error instanceof TypeError ? 'network' : 'unknown'), detail)
}
