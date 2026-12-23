/**
 * `ctx.editor`: the one way a file tab comes to be, and what others read of the open files. The file tree calls it as
 * any other plugin would.
 * @module
 */
import { isAbsoluteWorkspacePath } from '@deepseek-ai/dsh-util-workspace-path'
import type { CanvasService, ComponentId, NewComponent, OpenResult } from '@openatelier/canvas/client/contract'
import { derived } from '@openatelier/canvas/client/observable'
import type { TabSessions } from '@openatelier/canvas/client/tab-sessions'
import {
  EDITOR_KIND, type EditorService, type EditorSnapshot, type OpenFileOptions, type OpenFileRefusal, type OpenFileResult,
} from '../contract.ts'
import type { FileCards } from './file-cards.ts'
import { settledPath } from './path.ts'
import type { EditorSession } from './sessions.ts'
import { editorStateSchema } from './state.ts'

/** What the service asks of the canvas. */
export type CanvasOfFiles = Pick<CanvasService, 'cards' | 'components' | 'focused' | 'addComponent' | 'createCard' | 'reveal'>

/** Someone asked for the file: the canvas brings it to them, with the keyboard. */
const TO_THE_USER = { userInitiated: true } as const

function refusalOf({ path, line }: OpenFileOptions): OpenFileRefusal | undefined {
  if (!isAbsoluteWorkspacePath(path)) return 'relative-path'
  const isLine = line === undefined || (Number.isSafeInteger(line) && line >= 1)
  return isLine ? undefined : 'invalid-line'
}

function isShown(result: OpenResult): result is Extract<OpenResult, { readonly status: 'opened' | 'revealed' }> {
  return result.status === 'opened' || result.status === 'revealed'
}

/**
 * Make the service.
 * @param canvas - the canvas the files go on.
 * @param sessions - the file tabs' models.
 * @param cards - which card takes a file.
 * @returns the service.
 */
export function createEditorService(canvas: CanvasOfFiles, sessions: TabSessions<EditorSession>, cards: FileCards): EditorService {
  const tabShowing = (path: string): ComponentId | undefined => cards.openFiles().find((tab) => {
    const state = editorStateSchema.safeParse(tab.state)
    return state.success && state.data.path === path
  })?.id

  const place = (options: OpenFileOptions): Promise<OpenResult> => {
    const tab: NewComponent = { kind: EDITOR_KIND, mode: 'state', state: { path: options.path } }
    const cardId = options.cardId ?? (options.inNewCard === true ? undefined : cards.latest()?.id)
    if (cardId !== undefined) return canvas.addComponent(cardId, tab, TO_THE_USER)
    const near = canvas.focused.getSnapshot()?.cardId
    return canvas.createCard({ first: tab, ...near === undefined ? {} : { near }, ...TO_THE_USER })
  }

  const show = async (options: OpenFileOptions): Promise<OpenFileResult> => {
    const openTab = tabShowing(options.path)
    const result = openTab === undefined
      ? await place(options)
      : await canvas.reveal(openTab, { focus: true, ...TO_THE_USER })
    if (!isShown(result)) return { status: 'rejected', reason: 'no-card' }
    sessions.get(result.componentId)?.goTo(options.line)
    return { status: openTab === undefined ? 'opened' : 'revealed', tabId: result.componentId, cardId: result.cardId }
  }

  // One at a time: a second click on a file whose tab is still being made finds that tab instead of making another.
  let last: Promise<unknown> = Promise.resolve()
  const inTurn = (options: OpenFileOptions): Promise<OpenFileResult> => {
    const turn = last.then(() => show(options))
    last = turn.catch(() => undefined)
    return turn
  }

  const snapshotOf = (tabId: ComponentId): EditorSnapshot | undefined => sessions.get(tabId)?.snapshot.getSnapshot()

  /** Follow whichever tab `read` names, as it comes, changes, goes, or gives way to another. */
  const follow = (read: () => ComponentId | undefined, listener: () => void): () => void => {
    let heard: EditorSnapshot | undefined
    let stopSnapshot = (): void => {}
    let followed: EditorSession | undefined
    const update = (): void => {
      const tabId = read()
      const session = tabId === undefined ? undefined : sessions.get(tabId)
      if (session !== followed) {
        stopSnapshot()
        followed = session
        stopSnapshot = session?.snapshot.subscribe(update) ?? (() => {})
      }
      const now = session?.snapshot.getSnapshot()
      if (now === heard) return
      heard = now
      listener()
    }
    const sources = [sessions.changes, cards.changes, canvas.cards, canvas.components]
    const stops = sources.map(source => source.subscribe(update))
    // What is there already is read, not told.
    const tabId = read()
    followed = tabId === undefined ? undefined : sessions.get(tabId)
    heard = followed?.snapshot.getSnapshot()
    stopSnapshot = followed?.snapshot.subscribe(update) ?? (() => {})
    return () => {
      stopSnapshot()
      for (const stop of stops) stop()
    }
  }

  const readCurrent = (): ComponentId | undefined => cards.current()
  return {
    open(options) {
      const refusal = refusalOf(options)
      return refusal === undefined ? inTurn({ ...options, path: settledPath(options.path) }) : Promise.resolve({ status: 'rejected', reason: refusal })
    },
    goTo(tabId, line) {
      if (Number.isSafeInteger(line) && line >= 1) sessions.get(tabId)?.goTo(line)
    },
    getSnapshot: snapshotOf,
    subscribe: (tabId, listener) => follow(() => tabId, listener),
    current: derived([{ getSnapshot: () => undefined, subscribe: listener => follow(readCurrent, listener) }], () => {
      const tabId = readCurrent()
      return tabId === undefined ? undefined : snapshotOf(tabId)
    }),
  }
}
