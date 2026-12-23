/**
 * Whether a host insists on a sound connection (HSTS), from Chromium's own list or because it said so earlier. Electron
 * tells neither with a certificate's fault nor when asked, but it shows: an `http:` request to such a host is redirected
 * to `https:` before it leaves, and any other can be stopped before it does. So one is made, and never goes out.
 */
import { randomUUID } from 'node:crypto'
import type { Session } from 'electron'

/** Where the requests of {@link StrictHosts} go; a page's own request there has no token of ours. */
const PROBE_PATH = '/.well-known/openatelier-strict-host/'
const PROBES = { urls: [`http://*${PROBE_PATH}*`] }
const INTERNAL_REDIRECT = 307
const REASON_HEADER = 'non-authoritative-reason'
const STRICT_REASON = 'HSTS'
/** Nothing leaves the computer, so an answer takes milliseconds. */
const ANSWER_WITHIN_MS = 2000

function isStrictRedirect(status: number, headers: Record<string, string[]> | undefined): boolean {
  const reasons = Object.entries(headers ?? {}).filter(([name]) => name.toLowerCase() === REASON_HEADER).flatMap(([, values]) => values)
  return status === INTERNAL_REDIRECT && reasons.includes(STRICT_REASON)
}

/** Asks one Session, which is where a host's own word is kept. */
export class StrictHosts {
  private readonly asked = new Map<string, (isStrict: boolean) => void>()

  /** @param browserSession - the Session of the guests asked about; its `http:` listeners for {@link PROBE_PATH} are taken. */
  constructor(private readonly browserSession: Session) {
    browserSession.webRequest.onBeforeRedirect(PROBES, ({ url, statusCode, responseHeaders }) => {
      this.answer(url, isStrictRedirect(statusCode, responseHeaders))
    })
    browserSession.webRequest.onBeforeSendHeaders(PROBES, ({ url }, callback) => {
      const isOurs = this.answer(url, false)
      callback({ cancel: isOurs })
    })
  }

  /**
   * @param address - an absolute `https:` or `wss:` URL.
   * @returns whether its host insists on a sound connection; also true when that cannot be told.
   */
  async isStrict(address: string): Promise<boolean> {
    const token = randomUUID()
    const answered = Promise.withResolvers<boolean>()
    this.asked.set(token, answered.resolve)
    const giveUp = (): void => { answered.resolve(true) }
    const timer = setTimeout(giveUp, ANSWER_WITHIN_MS)
    const { host } = new URL(address)
    // It is redirected or stopped either way; whatever else ends it says nothing of the host.
    this.browserSession.fetch(`http://${host}${PROBE_PATH}${token}`, { redirect: 'manual' }).then(giveUp, giveUp)
    try {
      return await answered.promise
    } finally {
      clearTimeout(timer)
      this.asked.delete(token)
    }
  }

  /** @returns whether the request is one of these. */
  private answer(url: string, isStrict: boolean): boolean {
    const answer = this.asked.get(new URL(url).pathname.slice(PROBE_PATH.length))
    answer?.(isStrict)
    return answer !== undefined
  }
}
