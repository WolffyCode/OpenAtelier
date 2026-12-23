/**
 * The file tree tabs as their menus and keys use them: each reads the canvas's record of its tab, moves the drawn tree
 * through its controls, and writes what the user chose back to the record.
 * @module
 */
import type { FileBrowserEntry, FileBrowserPlace } from '@deepseek-ai/dsh-client-ui-sidebar-files/client'
import type { CardId, ComponentId } from '@openatelier/canvas/client/contract'
import type { TabSessions } from '@openatelier/canvas/client/tab-sessions'
import type { EditorService } from '@openatelier/component-editor/client/contract'
import type { FileIconsService } from '@openatelier/ui-brand/client/file-icons'
import { relativeDirectoryUnder } from '@deepseek-ai/dsh-util-workspace-path'
import { FILES_KIND, type FilesTabState, type FilesView } from '../contract.ts'
import type { KeptThings } from './kept.ts'
import type { TreeLifetime } from './lifetime.ts'
import { goTogether } from './links.ts'
import type { MenuTree } from './menu.ts'
import type { OpenWith } from './open-with.ts'
import type { CanvasOfTrees } from './service.ts'
import { filesStateSchema, viewOf, withPlace, withView } from './state.ts'

/** What the tabs ask of the application. */
export interface TreePorts {
  readonly canvas: Pick<CanvasOfTrees, 'components' | 'setState'>
  readonly trees: Pick<TabSessions<TreeLifetime>, 'get'>
  readonly editor: () => EditorService | undefined
  readonly icons: () => FileIconsService | undefined
  readonly reveal: (path: string) => Promise<void>
  readonly say: (words: string) => void
  readonly kept: Pick<KeptThings, 'colors' | 'setColor' | 'settings'>
  /** Open the application's settings where the trees' are; undefined while there are none. */
  readonly openSettings: () => (() => void) | undefined
  /** Open a terminal in a folder; undefined while there are none. */
  readonly openTerminal: () => ((folder: string) => Promise<void>) | undefined
  readonly programs: Pick<OpenWith, 'applicationsFor' | 'open'>
  /** Ask, beside the anchor, whether so many files should open. */
  readonly mayOpenMany: (count: number, anchor: DOMRect) => Promise<boolean>
}

/** Opening more files than this at once asks first (目录树规格 3.3). */
const OPENS_UNASKED = 10

/** Thousands of folders nobody means when they ask for everything. */
const INSTALLED_FOLDER = 'node_modules'

/** Opening a folder whole is told of once it takes longer. */
const EXPANDING_SHOWN_AFTER_MS = 500
/** It waits this long at most to be told what Git ignores. */
const IGNORED_KNOWN_WITHIN_MS = 3000

/** How a file is opened from the tree. */
export type FileOpening = 'open' | 'keep' | 'beside'

/** The open tabs. */
export class FileTrees {
  /** @param ports - what they ask of the application. */
  constructor(private readonly ports: TreePorts) {}

  /**
   * A tab's state as the canvas has it.
   * @param tabId - the tab.
   * @returns the state; undefined when the tab is gone or its record is broken.
   */
  stateOf(tabId: ComponentId): FilesTabState | undefined {
    const tab = this.ports.canvas.components.getSnapshot().find(each => each.id === tabId && each.kind === FILES_KIND)
    const state = filesStateSchema.safeParse(tab?.state)
    return state.success ? state.data : undefined
  }

  /**
   * Change how a tab shows its folders.
   * @param tabId - the tab.
   * @param change - the choices.
   */
  setView(tabId: ComponentId, change: Partial<FilesView>): void {
    this.write(tabId, state => withView(state, change, this.ports.kept.settings.getSnapshot().view))
  }

  /**
   * Keep where a tab's tree is.
   * @param tabId - the tab.
   * @param directory - the directory the place is in; the tab may have moved on since.
   * @param place - the open folders and how far it is scrolled.
   * @param place.expanded - the open folders' absolute paths.
   * @param place.scrollTop - in pixels.
   */
  keepPlace(tabId: ComponentId, directory: string, place: FileBrowserPlace): void {
    if (this.stateOf(tabId)?.directory !== directory) return
    this.write(tabId, state => withPlace(state, place))
  }

  /**
   * Open files, one after another so that they come in the order they are listed. Many of them open once the user has
   * said so, and none when not.
   * @param tabId - the tab they are opened from.
   * @param paths - the files.
   * @param how - where the keyboard goes, and whether the files get a card of their own.
   */
  async open(tabId: ComponentId, paths: readonly string[], how: FileOpening): Promise<void> {
    const editor = this.ports.editor()
    if (editor === undefined) return
    const lifetime = this.ports.trees.get(tabId)
    if (lifetime === undefined) return
    if (paths.length > OPENS_UNASKED && !await this.ports.mayOpenMany(paths.length, lifetime.anchor?.() ?? new DOMRect())) return
    // Its rows are where the user is already; going to each file would let go of what is selected.
    lifetime.isOpeningFiles = true
    try {
      await this.openInOrder(editor, paths, how)
    } finally {
      lifetime.isOpeningFiles = false
      lifetime.followed = { path: editor.current.getSnapshot()?.path }
    }
  }

  /**
   * Open files in a card they were let go on, many of them once the user has said so.
   * @param cardId - the card.
   * @param paths - the files, in their order.
   * @param anchor - where they were let go.
   */
  async openIn(cardId: CardId, paths: readonly string[], anchor: DOMRect): Promise<void> {
    const editor = this.ports.editor()
    if (editor === undefined) return
    if (paths.length > OPENS_UNASKED && !await this.ports.mayOpenMany(paths.length, anchor)) return
    for (const path of paths) await editor.open({ path, cardId })
  }

  private async openInOrder(editor: EditorService, paths: readonly string[], how: FileOpening): Promise<void> {
    const [first, ...others] = paths
    if (first === undefined) return
    const opened = await editor.open({ path: first, ...how === 'beside' ? { inNewCard: true } : {} })
    if (opened.status === 'rejected') {
      console.warn('files: the file did not open', first, opened.reason)
      return
    }
    for (const path of others) await editor.open({ path, ...how === 'beside' ? { cardId: opened.cardId } : {} })
  }

  /**
   * The file in front is another, or the tree is drawn again: go to it when the tree is to follow, it is in the directory
   * and the two go together. The keyboard, the camera and a search stay as they are.
   * @param tabId - the tree's tab.
   */
  followFile(tabId: ComponentId): void {
    const lifetime = this.ports.trees.get(tabId)
    if (lifetime === undefined || lifetime.isOpeningFiles) return
    const file = this.ports.editor()?.current.getSnapshot()
    const before = lifetime.followed
    lifetime.followed = { path: file?.path }
    // A tree that has just come stays where it was left.
    if (file === undefined || before === undefined || before.path === file.path) return
    const state = this.stateOf(tabId)
    const isInTree = state?.directory !== undefined && relativeDirectoryUnder(state.directory, file.path) !== undefined
    if (!isInTree || !viewOf(state, this.ports.kept.settings.getSnapshot().view).isFollowing) return
    const isBusy = lifetime.controls?.isSearchOpen === true || lifetime.editing.view.getSnapshot().naming !== undefined
    const tabs = this.ports.canvas.components.getSnapshot()
    const [tree, shown] = [tabId, file.tabId].map(id => tabs.find(tab => tab.id === id))
    if (isBusy || tree === undefined || shown === undefined || !goTogether(tree, shown)) return
    this.show(tabId, file.path, false)
  }

  /**
   * Bring an entry into sight in a tree and select it, now or once the tree is there.
   * @param tabId - the tree's tab.
   * @param path - the entry's absolute path.
   * @param takesKeyboard - whether the keyboard goes to it.
   */
  show(tabId: ComponentId, path: string, takesKeyboard: boolean): void {
    const lifetime = this.ports.trees.get(tabId)
    if (lifetime === undefined) return
    lifetime.toShow = { path, takesKeyboard }
    this.showWaiting(tabId)
  }

  /**
   * The tree is there: go to what waited for it.
   * @param tabId - the tree's tab.
   */
  showWaiting(tabId: ComponentId): void {
    const lifetime = this.ports.trees.get(tabId)
    const waiting = lifetime?.toShow
    if (lifetime === undefined || waiting === undefined) return
    const directory = this.stateOf(tabId)?.directory
    // The tree has gone to another directory since.
    if (directory !== undefined && relativeDirectoryUnder(directory, waiting.path) === undefined) {
      lifetime.toShow = undefined
      return
    }
    if (lifetime.controls?.showEntry(waiting.path, waiting.takesKeyboard) === true) lifetime.toShow = undefined
  }

  /**
   * A tab for its menus.
   * @param tabId - the tab.
   * @returns the tab; undefined while no directory is chosen or it is not drawn.
   */
  menuTree(tabId: ComponentId): MenuTree | undefined {
    const state = this.stateOf(tabId)
    const lifetime = this.ports.trees.get(tabId)
    const controls = lifetime?.controls
    if (state?.directory === undefined || lifetime === undefined || controls === undefined) return undefined
    const icons = this.ports.icons()
    const themeInForce = icons?.current.getSnapshot()
    return {
      directory: state.directory,
      view: viewOf(state, this.ports.kept.settings.getSnapshot().view),
      isInRepository: lifetime.git.view.getSnapshot() !== undefined,
      tellAbout: (path) => { lifetime.tellAbout?.(path) },
      openSettings: this.ports.openSettings(),
      isShowingHidden: controls.isShowingHidden,
      setView: (change) => { this.setView(tabId, change) },
      iconThemes: (icons?.themes.getSnapshot() ?? []).map(theme => ({ ...theme, isInForce: theme.id === themeInForce })),
      chooseIcons: (id) => { icons?.choose(id) },
      showHidden: controls.showHidden,
      find: () => { this.find(tabId) },
      collapseAll: controls.collapseAll,
      refresh: controls.refresh,
      chooseFolder: () => { lifetime.chooseFolder?.() },
      editing: lifetime.editing,
      colors: this.ports.kept.colors.getSnapshot(),
      setColor: (paths, color) => { this.ports.kept.setColor(paths, color) },
      expandAll: (path) => { this.expandAll(tabId, path) },
      applicationsFor: path => this.ports.programs.applicationsFor(path),
      openWith: (path, application) => this.ports.programs.open(path, application),
      open: this.ports.editor() === undefined
        ? undefined
        : (paths, isInNewCard) => { this.open(tabId, paths, isInNewCard ? 'beside' : 'open').catch(reportFailedOpening) },
      reveal: this.ports.reveal,
      openTerminal: this.ports.openTerminal(),
      copied: this.ports.say,
    }
  }

  /**
   * What the commands of a tab are for.
   * @param tabId - the tab.
   * @returns the selected entries that have a row; none stands for the directory.
   */
  selectedIn(tabId: ComponentId): readonly FileBrowserEntry[] {
    return this.ports.trees.get(tabId)?.controls?.commandEntries() ?? []
  }

  /**
   * Open everything in a folder, but for what is not shown, installed or ignored by Git; what is in an ignored folder is
   * all ignored, and is opened when that is the folder asked for. A large folder is not opened to its end, and the tab
   * says so. One folder at a time: asked for again, it goes on with the new one alone.
   * @param tabId - the tab.
   * @param path - the folder's absolute path.
   */
  expandAll(tabId: ComponentId, path: string): void {
    const lifetime = this.ports.trees.get(tabId)
    const controls = lifetime?.controls
    const directory = this.stateOf(tabId)?.directory
    if (lifetime === undefined || controls === undefined || directory === undefined) return
    const startedAt = performance.now()
    lifetime.stopExpanding?.()
    const stopping = new AbortController()
    const stop = (): void => { stopping.abort() }
    lifetime.stopExpanding = stop
    const telling = setTimeout(() => { lifetime.editing.say('expand.running') }, EXPANDING_SHOWN_AFTER_MS)
    const expand = async (): Promise<Awaited<ReturnType<typeof controls.expandAll>>> => {
      const { git } = lifetime
      if (git.canAsk) await git.know(directory, AbortSignal.any([stopping.signal, AbortSignal.timeout(IGNORED_KNOWN_WITHIN_MS)]))
      const isIgnored = git.view.getSnapshot()?.isIgnored
      const skipsIgnored = isIgnored?.(path) === false
      const skips = (each: string, name: string): boolean => name === INSTALLED_FOLDER || (skipsIgnored && isIgnored(each))
      return controls.expandAll(path, skips, stopping.signal)
    }
    void expand().then((outcome) => {
      clearTimeout(telling)
      // Another one has taken over, or the tab is gone.
      if (lifetime.stopExpanding !== stop || lifetime.signal.aborted) return
      lifetime.stopExpanding = undefined
      if (outcome === 'cut') lifetime.editing.say('expand.cut')
      else if (outcome === 'stopped') lifetime.editing.say('expand.stopped')
      else if (performance.now() - startedAt >= EXPANDING_SHOWN_AFTER_MS) lifetime.editing.hush()
    })
  }

  /**
   * Show a tab's search with the keyboard in it.
   * @param tabId - the tab.
   */
  find(tabId: ComponentId): void {
    const controls = this.ports.trees.get(tabId)?.controls
    if (controls?.isSearchOpen === false) controls.toggleSearch()
  }

  private write(tabId: ComponentId, change: (state: FilesTabState) => FilesTabState): void {
    const state = this.stateOf(tabId)
    if (state === undefined) return
    const next = change(state)
    if (JSON.stringify(next) === JSON.stringify(state)) return
    this.ports.canvas.setState(tabId, next).catch((error: unknown) => {
      // The tab goes on as it is; only what would be kept of it for the next start is lost.
      console.warn('files: the tab could not be kept', error)
    })
  }
}

/**
 * Leave a trace of files that did not open; the canvas shows nothing then.
 * @param error - what was thrown.
 */
export function reportFailedOpening(error: unknown): void {
  console.error('files: a file did not open', error)
}
