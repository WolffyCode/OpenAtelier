/**
 * `ctx.files`: how a file tree tab comes to be and moves to another directory. The tab's own first row sends the same
 * commands. What a tab shows is the canvas's record of it and is kept nowhere else.
 * @module
 */
import { isAbsoluteWorkspacePath } from '@deepseek-ai/dsh-util-workspace-path'
import type { CanvasService, ComponentId, ComponentSummary, NewComponent, OpenResult } from '@openatelier/canvas/client/contract'
import { FILES_KIND, type FilesService, type FilesSnapshot, type FilesTabState } from '../contract.ts'
import { treeOf } from './links.ts'
import { folderPathOf } from './paths.ts'
import { filesStateSchema } from './state.ts'

/** What the service asks of the canvas. */
export type CanvasOfTrees = Pick<
  CanvasService, 'cards' | 'components' | 'focused' | 'addComponent' | 'createCard' | 'reveal' | 'setState'
>

/** Someone asked for the tree: the canvas brings it to them, with the keyboard. */
const TO_THE_USER = { userInitiated: true } as const

/**
 * What a new tab begins with when it is made beside another: a copy of a file tree shows the same directory.
 * @param canvas - the canvas's tabs.
 * @param near - the tab beside it, when there is one.
 * @returns the state of the new tab.
 */
export function stateBeside(canvas: Pick<CanvasService, 'components'>, near: ComponentId | undefined): FilesTabState {
  const beside = canvas.components.getSnapshot().find(tab => tab.id === near && tab.kind === FILES_KIND)
  const state = filesStateSchema.safeParse(beside?.state)
  return state.success ? state.data : {}
}

/**
 * Make the service.
 * @param canvas - the canvas the trees go on.
 * @param onOpened - told of each directory a tab was given.
 * @param show - brings an entry into sight in a tree, once that is drawn.
 * @returns the service.
 */
export function createFilesService(
  canvas: CanvasOfTrees, onOpened: (directory: string) => void, show: (tabId: ComponentId, path: string) => void,
): FilesService {
  const tabOf = (tabId: ComponentId): ComponentSummary | undefined => canvas.components.getSnapshot()
    .find(tab => tab.id === tabId && tab.kind === FILES_KIND && tab.status === 'open')
  const snapshotOf = (tabId: ComponentId): FilesSnapshot | undefined => {
    const state = filesStateSchema.safeParse(tabOf(tabId)?.state)
    return state.success ? { tabId, directory: state.data.directory } : undefined
  }
  const inNewCard = (first: NewComponent, near = canvas.focused.getSnapshot()?.cardId): Promise<OpenResult> => {
    return canvas.createCard({ first, ...near === undefined ? {} : { near }, ...TO_THE_USER })
  }
  return {
    async open({ directory, cardId } = {}) {
      if (directory !== undefined && !isAbsoluteWorkspacePath(directory)) return { status: 'rejected', reason: 'relative-directory' }
      const tab: NewComponent = { kind: FILES_KIND, mode: 'state', state: directory === undefined ? {} : { directory } }
      const result = cardId === undefined ? await inNewCard(tab) : await canvas.addComponent(cardId, tab, TO_THE_USER)
      if (result.status !== 'opened') return { status: 'rejected', reason: 'no-card' }
      if (directory !== undefined) onOpened(directory)
      return { status: 'opened', tabId: result.componentId, cardId: result.cardId }
    },
    async locate({ path, from }) {
      if (!isAbsoluteWorkspacePath(path)) return { status: 'rejected', reason: 'relative-path' }
      const tree = treeOf(canvas, path, from)
      const directory = folderPathOf(path)
      const asking = canvas.components.getSnapshot().find(tab => tab.id === from)
      const result = tree === undefined
        ? await inNewCard({ kind: FILES_KIND, mode: 'state', state: { directory } }, asking?.cardId)
        : await canvas.reveal(tree.id, { focus: true, ...TO_THE_USER })
      if (result.status !== 'opened' && result.status !== 'revealed') return { status: 'rejected', reason: 'no-card' }
      if (tree === undefined) onOpened(directory)
      show(result.componentId, path)
      return { status: tree === undefined ? 'opened' : 'revealed', tabId: result.componentId, cardId: result.cardId }
    },
    async setDirectory(tabId, directory) {
      if (!isAbsoluteWorkspacePath(directory)) return { status: 'rejected', reason: 'relative-directory' }
      const tab = tabOf(tabId)
      if (tab === undefined) return { status: 'rejected', reason: 'no-tab' }
      const state = filesStateSchema.safeParse(tab.state)
      // How it is shown stays; what was open in the other directory does not.
      const view = state.success && state.data.view !== undefined ? { view: state.data.view } : {}
      const written = await canvas.setState(tabId, { directory, ...view } satisfies FilesTabState)
      if (written.status !== 'written') return { status: 'rejected', reason: 'not-saved' }
      onOpened(directory)
      return { status: 'changed' }
    },
    getSnapshot: snapshotOf,
    subscribe(tabId, listener) {
      let heard = snapshotOf(tabId)
      return canvas.components.subscribe(() => {
        const now = snapshotOf(tabId)
        const isSame = (now === undefined) === (heard === undefined) && now?.directory === heard?.directory
        if (isSame) return
        heard = now
        listener()
      })
    },
  }
}
