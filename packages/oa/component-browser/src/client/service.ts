/**
 * `ctx.browser`, the web browser's standard API. Every method lands on a tab's session, on the same commands the tab's own
 * view sends. A browser tab comes into being through `open` only: at an address, or blank as the grid's 「浏览器」 opens it.
 * @module
 */
import type { ComponentId, OpenResult } from '@openatelier/canvas/client/contract'
import type {
  BrowserCommandResult, BrowserOpenOptions, BrowserOpenResult, BrowserService, BrowserTabState,
} from '../contract.ts'
import type { BrowserSession, BrowserSessions } from './sessions.ts'

/** Whether the canvas made the tab: it answers `opened` for a new tab and `revealed` for one it only brought forward. */
function isOpened(result: OpenResult): result is Extract<OpenResult, { readonly status: 'opened' | 'revealed' }> {
  return result.status === 'opened' || result.status === 'revealed'
}

/** What the service needs to put a new tab on the canvas. */
export interface BrowserServiceOptions {
  readonly sessions: BrowserSessions
  /**
   * Add a tab with a record to the canvas.
   * @param state - the record the tab begins with.
   * @param options - where the tab goes, and whether the canvas brings it to the user.
   * @returns what the canvas came to.
   */
  readonly addTab: (state: BrowserTabState, options: BrowserOpenOptions) => Promise<OpenResult>
}

/**
 * Make `ctx.browser`.
 * @param options - the tabs' sessions and the way onto the canvas.
 * @returns the service.
 */
export function createBrowserService(options: BrowserServiceOptions): BrowserService {
  const { sessions, addTab } = options
  const openRecord = async (state: BrowserTabState, openOptions: BrowserOpenOptions): Promise<BrowserOpenResult> => {
    const result = await addTab(state, openOptions)
    if (!isOpened(result)) {
      return { status: 'rejected', reason: { kind: 'canvas', result } }
    }
    return { status: 'opened', tabId: result.componentId, cardId: result.cardId }
  }
  const send = (tabId: ComponentId, run: (session: BrowserSession) => BrowserCommandResult): BrowserCommandResult => {
    const session = sessions.sessionOf(tabId)
    if (session === undefined) return { status: 'rejected', reason: 'missing-tab' }
    return run(session)
  }
  return {
    async open(openOptions: BrowserOpenOptions = {}) {
      const url = openOptions.url
      if (url === undefined) return openRecord(sessions.blankTab(), openOptions)
      const begun = sessions.addressTab(url)
      if ('failure' in begun) return { status: 'rejected', reason: { kind: 'address', failure: begun.failure } }
      return openRecord(begun, openOptions)
    },
    navigate: (tabId, url) => send(tabId, session => session.navigate(url)),
    goBack: tabId => send(tabId, session => session.goBack()),
    goForward: tabId => send(tabId, session => session.goForward()),
    reload: tabId => send(tabId, session => session.reload()),
    getSnapshot: tabId => sessions.sessionOf(tabId)?.getSnapshot(),
    subscribe: (tabId, listener) => {
      // A tab that is not there yet is heard of once it comes.
      const session = sessions.sessionOf(tabId)
      return session === undefined ? sessions.follow(listener) : session.subscribe(listener)
    },
  }
}
