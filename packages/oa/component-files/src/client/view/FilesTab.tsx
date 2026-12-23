/**
 * The body of a file tree tab (目录树规格): DSH's file browser draws the tree from the row of its directory, which has
 * the buttons to change it and to search. An empty tab asks for a directory first. The rows look like the conversation tree's.
 * @module
 */
import {
  useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState,
  type ClipboardEvent, type KeyboardEvent, type MouseEvent, type ReactNode, type SyntheticEvent,
} from 'react'
import type {
  FileBrowserControls, FileBrowserEntry, FileBrowserInput, FileBrowserPlace, TreeFinding,
} from '@deepseek-ai/dsh-client-ui-sidebar-files/client'
import type { ContextMenuTarget } from '@deepseek-ai/dsh-client-ui-context-menu/client'
import type { HostObservable, PropsLocale, PropsRenderFactories, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-host-directory-picker-auto/client'
import { NEVER_SEARCHED_NAMES } from '@deepseek-ai/dsh-api-workspace-files/never-listed'
import { workspaceTitleOf } from '@deepseek-ai/dsh-util-workspace-path'
import { derived, ValueSource } from '@openatelier/canvas/client/observable'
import type { TabSessions } from '@openatelier/canvas/client/tab-sessions'
import { useObserved } from '@openatelier/canvas/client/use-observed'
import type { EditorService } from '@openatelier/component-editor/client/contract'
import type { SearchService } from '@openatelier/search/client/contract'
import { Icon } from '@openatelier/ui-brand/client/icons'
import { followScrolling, QUIET_SCROLL_CLASS } from '@openatelier/ui-brand/client/quiet-scroll'
import { V1_TOKENS_CLASS } from '@openatelier/ui-brand/client/v1-tokens'
import type { FilesKind, FilesService, FilesView } from '../../contract.ts'
import type { TreeLifetime } from '../lifetime.ts'
import { COPYING_FOLDER } from '../../copying-folder.ts'
import type { FilesClipboard } from '../clipboard.ts'
import { editingKey } from '../editing-keys.ts'
import type { TreeDrag } from '../dragging.ts'
import { folderColorVar } from '../folder-colors.ts'
import { incomingFiles } from '../host-files.ts'
import type { KeptThings } from '../kept.ts'
import { FILES_MENU_TARGET, folderFor, runEditingKey } from '../menu.ts'
import type { EditingView } from '../tree-editing.ts'
import type { FileFactsRemote, GitView } from '../git-view.ts'
import { nestBy } from '../nesting.ts'
import { rowLooks } from '../row-looks.ts'
import { orderOf, viewOf } from '../state.ts'
import { reportFailedOpening, type FileOpening, type FileTrees } from '../trees.ts'
import { About, type AboutItem } from './About.tsx'
import { useTreeDropping } from './dropping.tsx'
import { EditingDock, NameField, TakenCard } from './editing.tsx'
import { EmptyTab } from './EmptyTab.tsx'
import { FirstRow, RootButtons } from './RootRow.tsx'
import css from './files.module.css'

/** What the registration hands every tab body besides the canvas's own props. */
export interface FilesInjected {
  readonly files: Pick<FilesService, 'setDirectory'>
  readonly trees: Pick<TabSessions<TreeLifetime>, 'get'>
  readonly tabs: Pick<FileTrees, 'keepPlace' | 'open' | 'find' | 'menuTree' | 'selectedIn' | 'expandAll' | 'setView' | 'followFile' | 'showWaiting'>
  /** The files held to be pasted. */
  readonly clipboard: Pick<FilesClipboard, 'held'>
  /** The folders with a color, the directories opened last, and what every tree shows. */
  readonly kept: Pick<KeptThings, 'colors' | 'recent' | 'forget' | 'settings'>
  /** The home directory of the computer the files are on, while it is known. */
  readonly home: () => string | undefined
  /** What the Host tells of files, while it is there. */
  readonly facts: HostObservable<FileFactsRemote | undefined>
  /** What is dragged from a tree of this window. */
  readonly drag: TreeDrag
  /** The file plugin's service while it is there. */
  readonly editor: HostObservable<EditorService | undefined>
  /** The search plugin's service while it is there: ⌘F reaches the tab through it. */
  readonly search: HostObservable<Pick<SearchService, 'registerFind'> | undefined>
}

type Props = Pick<PropsRuntime<'canvas.component.body'>, 'useComponentInfo' | 'useContextMenu'> & PropsRenderFactories
  & PropsLocale<'oaFiles'> & FilesInjected

/** How long the tree rests before its place is recorded. */
const KEEP_PLACE_MS = 600

function nameOf(directory: string): string {
  return workspaceTitleOf(directory) || directory
}

/** What lies over a tree and has the keyboard to itself. */
const OVER_TREE = '[role="dialog"], [role="alertdialog"]'

/**
 * Whether something was done in the tree itself. React also passes on what was done in a menu of the tree's, though that is
 * drawn elsewhere in the document; and a key pressed there, or in a card over the tree, is not for the files selected in it.
 */
function isInTree({ currentTarget, target }: SyntheticEvent<HTMLElement>): boolean {
  const over = (target as Element).closest(OVER_TREE)
  return currentTarget.contains(target as Node) && (over === null || !currentTarget.contains(over))
}

/** The path of the file in front, for the row that marks it. */
function currentPathOf(editor: EditorService | undefined): HostObservable<string | undefined> {
  return derived(editor === undefined ? [] : [editor.current], () => editor?.current.getSnapshot()?.path)
}

/** The order the tree lists every folder in. */
function useOrder({ sortBy, isReversed, foldersFirst, letterCase }: FilesView) {
  return useMemo(
    () => orderOf({ sortBy, isReversed, foldersFirst, letterCase }),
    [sortBy, isReversed, foldersFirst, letterCase],
  )
}

/** What is no file of anybody's: version control's own folders, and what the system and this application write into folders. */
const LEFT_OUT: ReadonlySet<string> = new Set([...NEVER_SEARCHED_NAMES, COPYING_FOLDER])
/** What others wrote, thousands at a time: searched only along with what `.gitignore` says. */
const FINDING: TreeFinding = { ignored: ['node_modules'] }
const NO_STATES = new ValueSource<GitView | undefined>(undefined)

/** The Git states of the directory, followed while they are of use to the tree; else asked for once, as the menus say what can be shown. */
function useGitView(lifetime: TreeLifetime | undefined, directory: string | undefined, isUsed: boolean): GitView | undefined {
  const states = lifetime?.git
  useEffect(
    () => {
      if (states === undefined || directory === undefined) return undefined
      if (isUsed) return states.follow(directory)
      const leaving = new AbortController()
      void states.know(directory, leaving.signal)
      return () => { leaving.abort() }
    }, [states, directory, isUsed],
  )
  const view = useObserved(states?.view ?? NO_STATES)
  return isUsed ? view : undefined
}

const NOTHING_EDITED = new ValueSource<EditingView>({ naming: undefined, job: undefined, question: undefined, notice: undefined })

/** The entries that were cut and not pasted yet, wherever they are; the trees draw them subdued. */
function useCutPaths(clipboard: Pick<FilesClipboard, 'held'>): ReadonlySet<string> | undefined {
  const held = useObserved(clipboard.held)
  return useMemo(() => held?.mode === 'cut' ? new Set(held.items.map(item => item.path)) : undefined, [held])
}

/** The row the keyboard is on; the tab's first row while it is elsewhere. */
function questionAnchor(root: HTMLElement | null): DOMRect {
  const active = document.activeElement
  const row = root?.contains(active) === true ? active : root?.firstElementChild
  return row?.getBoundingClientRect() ?? new DOMRect()
}

/** Where the space below a row begins, in the pixels of the tree it is in; its top for an item without a row. */
function rowBelow(root: HTMLElement | null, path: string): number {
  const row = [...root?.querySelectorAll<HTMLElement>('[data-files-path]') ?? []].find(each => each.dataset.filesPath === path)
  const tree = row?.closest<HTMLElement>(`.${css.tree ?? ''}`)
  if (row === undefined || tree === null || tree === undefined) return 0
  // The canvas may draw the card at another scale.
  const scale = tree.getBoundingClientRect().width / tree.offsetWidth || 1
  return (row.getBoundingClientRect().bottom - tree.getBoundingClientRect().top) / scale
}

/** Record where the tree is once it rests, and at the latest when it is no longer drawn. */
function useKeptPlace(keep: (place: FileBrowserPlace) => void): (place: FileBrowserPlace) => void {
  const waiting = useRef<{ readonly place: FileBrowserPlace; readonly timer: number } | undefined>(undefined)
  const settle = useCallback((): void => {
    if (waiting.current === undefined) return
    window.clearTimeout(waiting.current.timer)
    const { place } = waiting.current
    waiting.current = undefined
    keep(place)
  }, [keep])
  useEffect(() => settle, [settle])
  return useCallback((place) => {
    window.clearTimeout(waiting.current?.timer)
    waiting.current = { place, timer: window.setTimeout(settle, KEEP_PLACE_MS) }
  }, [settle])
}

/** Gives the tab's menus and keys the controls of the tree that is drawn, for as long as it is. */
function ControlsHeld({ lifetime, controls }: {
  readonly lifetime: TreeLifetime | undefined
  readonly controls: FileBrowserControls | undefined
}): ReactNode {
  useLayoutEffect(() => {
    if (lifetime === undefined || controls === undefined) return undefined
    lifetime.controls = controls
    return () => { lifetime.controls = undefined }
  }, [lifetime, controls])
  return null
}

/**
 * Draw a file tree tab.
 * @param props - the canvas's hook for the tab, the Factories, the dictionary, the tabs' lifetimes and the services.
 * @returns the first row and the tree, or the request for a directory.
 */
export function FilesTab({
  useComponentInfo, useContextMenu, renderFactorySlot, t, files, trees, tabs, clipboard, kept, home, drag, editor: editorSource,
  search: searchSource, facts,
}: Props): ReactNode {
  const { component } = useComponentInfo<FilesKind>()
  const { id: tabId, state } = component
  const { directory } = state
  const settings = useObserved(kept.settings)
  const view = viewOf(state, settings.view)
  const order = useOrder(view)
  const lifetime = trees.get(tabId)
  const git = useGitView(lifetime, directory, view.isGitShown || !view.isIgnoredShown)
  const decorate = useMemo(() => rowLooks(view.isGitShown ? git : undefined, t), [git, view.isGitShown, t])
  const isIgnored = view.isIgnoredShown ? undefined : git?.isIgnored
  const isLeftOut = useMemo(() => isIgnored === undefined ? undefined : (_name: string, path: string) => isIgnored(path), [isIgnored])
  const nest = useMemo(() => view.isNested ? nestBy(settings.nesting) : undefined, [view.isNested, settings.nesting])
  const [about, setAbout] = useState<AboutItem>()
  const editor = useObserved(editorSource)
  const search = useObserved(searchSource)
  const current = useObserved(useMemo(() => currentPathOf(editor), [editor]))
  const editing = lifetime?.editing
  const { naming, job, question, notice: editingNotice } = useObserved(editing?.view ?? NOTHING_EDITED)
  const dimmed = useCutPaths(clipboard)
  const chosenColors = useObserved(kept.colors)
  const colors = useMemo(
    () => new Map(Object.entries(chosenColors).map(([path, color]) => [path, folderColorVar(color)])), [chosenColors],
  )
  const recent = useObserved(kept.recent)
  const forget = useCallback((path: string): void => { kept.forget(path) }, [kept])
  const [isPicking, setPicking] = useState(false)
  const [notice, setNotice] = useState<string>()
  const root = useRef<HTMLElement>(null)

  const openFiles = useCallback((paths: readonly string[], how: FileOpening = 'open'): void => {
    const button = document.activeElement
    tabs.open(tabId, paths, how).then(() => {
      // The canvas took the keyboard to the file; the tree takes it back.
      if (how === 'keep' && button instanceof HTMLElement && button.isConnected) button.focus({ preventScroll: true })
    }).catch(reportFailedOpening)
  }, [tabs, tabId])
  const pick = useCallback(() => {
    setNotice(undefined)
    setPicking(true)
  }, [])
  const onPicked = useCallback((path: string): void => {
    setNotice(undefined)
    setPicking(false)
    if (path === directory) return
    files.setDirectory(tabId, path).then(
      (result) => { if (result.status === 'rejected') setNotice(t('changeFailed')) },
      () => { setNotice(t('changeFailed')) },
    )
  }, [directory, files, tabId, t])
  const menuTarget = useCallback(
    (entries: readonly FileBrowserEntry[]): ContextMenuTarget => ({ kind: FILES_MENU_TARGET, value: { tabId, entries } }), [tabId],
  )
  const { getTriggerProps } = useContextMenu()
  // The first row and whatever no row covers stand for the directory.
  const directoryMenu = directory === undefined ? {} : getTriggerProps({ kind: FILES_MENU_TARGET, value: { tabId, entries: [] } })
  const onContextMenu = (event: MouseEvent<HTMLElement>): void => { if (isInTree(event)) directoryMenu.onContextMenu?.(event) }
  const namingField = useMemo((): FileBrowserInput['naming'] => {
    if (naming === undefined || editing === undefined) return undefined
    const path = naming.type === 'create' ? naming.folder : naming.item.path
    return { type: naming.type, path, field: <NameField key={path} naming={naming} editing={editing} t={t} /> }
  }, [naming, editing, t])
  const onRename = useCallback(({ path, name, type, isReadOnly }: FileBrowserEntry): void => {
    if (!isReadOnly) editing?.startRenaming({ path, name, isFolder: type === 'directory' })
  }, [editing])
  // Before the tree, which has uses of its own for the key.
  const onStopKey = (event: KeyboardEvent<HTMLElement>): void => {
    if (event.key !== 'Escape' || lifetime?.stopExpanding === undefined || !isInTree(event)) return
    event.preventDefault()
    event.stopPropagation()
    lifetime.stopExpanding()
  }
  const onEditingKey = (event: KeyboardEvent<HTMLElement>): void => {
    if (!isInTree(event)) return
    const isInField = event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement
    const key = event.defaultPrevented || isInField ? undefined : editingKey(event)
    const tree = key === undefined ? undefined : tabs.menuTree(tabId)
    if (key === undefined || tree === undefined) return
    event.preventDefault()
    runEditingKey(key, tabs.selectedIn(tabId), tree)
  }
  const onPaste = (event: ClipboardEvent<HTMLElement>): void => {
    const isInField = event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement
    if (isInField || directory === undefined || !isInTree(event)) return
    event.preventDefault()
    void editing?.pasteIncoming(incomingFiles(event.clipboardData), folderFor(tabs.selectedIn(tabId), directory))
  }
  const onExpandAll = useCallback((path: string): void => { tabs.expandAll(tabId, path) }, [tabs, tabId])
  const dropping = useTreeDropping({
    directory: directory ?? '', drag, t, controls: () => lifetime?.controls,
    onDrop: (dragged, into, mode) => { void editing?.drop(dragged, into, mode) }, onRefused: (reason) => { editing?.say(reason) },
  })
  const onPlace = useKeptPlace(useCallback((place: FileBrowserPlace): void => {
    if (directory !== undefined) tabs.keepPlace(tabId, directory, place)
  }, [tabs, tabId, directory]))
  // The tree tells its place as soon as it is there.
  const onTreePlace = useCallback((place: FileBrowserPlace): void => {
    onPlace(place)
    tabs.showWaiting(tabId)
  }, [onPlace, tabs, tabId])
  useEffect(() => { tabs.followFile(tabId) }, [tabs, tabId, current])

  useEffect(() => {
    if (lifetime === undefined) return undefined
    lifetime.chooseFolder = pick
    lifetime.anchor = () => questionAnchor(root.current)
    lifetime.tellAbout = (path) => { setAbout({ path, top: rowBelow(root.current, path) }) }
    return () => {
      lifetime.chooseFolder = undefined
      lifetime.tellAbout = undefined
      lifetime.anchor = undefined
    }
  }, [lifetime, pick])
  useEffect(() => search?.registerFind(tabId, () => { tabs.find(tabId) }), [search, tabs, tabId])
  useEffect(() => root.current === null ? undefined : followScrolling(root.current), [])

  const closeAbout = useCallback((isFromKeyboard: boolean): void => {
    setAbout(undefined)
    if (isFromKeyboard && about !== undefined) lifetime?.controls?.select([about.path], true)
  }, [about, lifetime])
  const rootButtons = useCallback((controls?: FileBrowserControls): ReactNode => (
    <>
      <ControlsHeld lifetime={lifetime} controls={controls} />
      <RootButtons directory={directory} recent={recent} controls={controls} onPick={pick} onOpen={onPicked} t={t} />
    </>
  ), [lifetime, directory, recent, pick, onPicked, t])
  // A directory that could be shown makes what was said of another old.
  useEffect(() => { setNotice(undefined) }, [directory])
  const told = useMemo(() => notice === undefined ? null : (
    <div className={css.notice}>
      <span role="alert">{notice}</span>
      <button type="button" aria-label={t('notice.close')} title={t('notice.close')} data-oa-files-notice-close onClick={() => { setNotice(undefined) }}>
        <Icon name="lucide/x" size={12} />
      </button>
    </div>
  ), [notice, t])
  const rootOfTree = useMemo((): FileBrowserInput['root'] => ({
    name: nameOf(directory ?? ''), title: directory, end: rootButtons,
    below: told,
  }), [directory, rootButtons, told])
  const startAt: FileBrowserPlace = {
    expanded: state.expanded ?? [], scrollTop: state.scrollTop ?? 0, ...state.isRootClosed === true ? { isRootClosed: true } : {},
  }
  const firstRow = <FirstRow directory={directory} onPick={pick} end={rootButtons()} t={t} />
  // A closed tab may be drawn once more before the canvas takes its body away.
  if (lifetime === undefined) return null
  const drawTree = (shown: string): ReactNode => (
    <div className={css.tree} onContextMenu={onContextMenu} onKeyDownCapture={onStopKey} onKeyDown={onEditingKey}
      onPaste={onPaste} {...dropping.handlers} data-docked={job !== undefined || editingNotice !== undefined || undefined}>
      {renderFactorySlot('files.browser', {
        id: tabId, signal: lifetime.signal, directory: shown, current, root: rootOfTree, order, isCompact: view.isCompact,
        leftOut: LEFT_OUT, isLeftOut, finding: FINDING, isShowingHidden: settings.isShowingHidden, decorate, nest, label: nameOf(shown),
        naming: namingField, dimmed, onRename, colors, isDraggable: true, dropInto: dropping.into, onExpandAll,
        startAt, onPlace: onTreePlace, menuTarget,
        onOpen: editor === undefined ? undefined : openFiles,
      }, { fallback: <>{firstRow}<p className={css.hint} role="alert">{t('unavailable')}</p></> })}
      {editing !== undefined && <EditingDock job={job} notice={editingNotice} editing={editing} t={t} />}
      {question !== undefined && <TakenCard question={question} t={t} />}
      {dropping.words}
      {about !== undefined && <About item={about} facts={facts} state={git?.stateOf(about.path)} onClose={closeAbout} t={t} />}
    </div>
  )
  return (
    <section ref={root} className={`${V1_TOKENS_CLASS} ${QUIET_SCROLL_CLASS} ${css.root}`} data-oa-files={directory ?? ''}
      {...directory === undefined ? { ...directoryMenu, tabIndex: undefined } : {}}>
      {directory === undefined
        ? (
          <>
            {told}
            <EmptyTab recent={recent} home={home()} drag={drag} choose={pick} open={onPicked} forget={forget} refuse={setNotice} t={t} />
          </>
        )
        : drawTree(directory)}
      {renderFactorySlot('directory.browser', {
        open: isPicking,
        busy: false,
        onPicked,
        onCancel: () => { setPicking(false) },
        onError: (reason) => {
          setPicking(false)
          setNotice(t('chooseFailed', { reason }))
        },
      })}
    </section>
  )
}
