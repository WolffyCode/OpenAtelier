/**
 * The body of a file tree tab (目录树规格): the first row names the directory and changes it, and DSH's file browser
 * draws the tree below. An empty tab asks for a directory first. The rows look like the conversation tree's.
 * @module
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent, type KeyboardEvent, type ReactNode } from 'react'
import type {
  FileBrowserControls, FileBrowserEntry, FileBrowserInput, FileBrowserPlace,
} from '@deepseek-ai/dsh-client-ui-sidebar-files/client'
import { VERSION_CONTROL_NAMES } from '@deepseek-ai/dsh-api-workspace-files/never-listed'
import type { ContextMenuTarget } from '@deepseek-ai/dsh-client-ui-context-menu/client'
import type { HostObservable, PropsLocale, PropsRenderFactories, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-host-directory-picker-auto/client'
import { workspaceTitleOf } from '@deepseek-ai/dsh-util-workspace-path'
import { derived, ValueSource } from '@openatelier/canvas/client/observable'
import type { TabSessions } from '@openatelier/canvas/client/tab-sessions'
import { useObserved } from '@openatelier/canvas/client/use-observed'
import type { EditorService } from '@openatelier/component-editor/client/contract'
import type { SearchService } from '@openatelier/search/client/contract'
import { Icon } from '@openatelier/ui-brand/client/icons'
import { followScrolling, QUIET_SCROLL_CLASS } from '@openatelier/ui-brand/client/quiet-scroll'
import { V1_TOKENS_CLASS } from '@openatelier/ui-brand/client/v1-tokens'
import { DEFAULT_VIEW, type FilesKind, type FilesService, type FilesView } from '../../contract.ts'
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
import { orderOf } from '../state.ts'
import { reportFailedOpening, type FileOpening, type FileTrees } from '../trees.ts'
import { useTreeDropping } from './dropping.tsx'
import { EditingDock, NameField, TakenCard } from './editing.tsx'
import { EmptyTab } from './EmptyTab.tsx'
import css from './files.module.css'

/** What the registration hands every tab body besides the canvas's own props. */
export interface FilesInjected {
  readonly files: Pick<FilesService, 'setDirectory'>
  readonly trees: Pick<TabSessions<TreeLifetime>, 'get'>
  readonly tabs: Pick<FileTrees, 'keepPlace' | 'open' | 'find' | 'menuTree' | 'selectedIn' | 'expandAll'>
  /** The files held to be pasted. */
  readonly clipboard: Pick<FilesClipboard, 'held'>
  /** The folders with a color, and the directories opened last. */
  readonly kept: Pick<KeptThings, 'colors' | 'recent' | 'forget'>
  /** What is dragged from a tree of this window. */
  readonly drag: TreeDrag
  /** The file plugin's service while it is there. */
  readonly editor: HostObservable<EditorService | undefined>
  /** The search plugin's service while it is there: ⌘F reaches the tab through it. */
  readonly search: HostObservable<Pick<SearchService, 'registerFind'> | undefined>
}

type Props = Pick<PropsRuntime<'canvas.component.body'>, 'useComponentInfo' | 'useContextMenu'> & PropsRenderFactories
  & PropsLocale<'oaFiles'> & FilesInjected

/** The first row's drawings, as in the conversation tree's top row. */
const ICON_PX = 16
const CHEVRON_PX = 12
/** How long the tree rests before its place is recorded. */
const KEEP_PLACE_MS = 600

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

/** What is no file of anybody's: version control's own directories, and what the operating system writes into every one. */
const LEFT_OUT: ReadonlySet<string> = new Set([...VERSION_CONTROL_NAMES, '.DS_Store', 'Thumbs.db', COPYING_FOLDER])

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
  useComponentInfo, useContextMenu, renderFactorySlot, t, files, trees, tabs, clipboard, kept, drag, editor: editorSource,
  search: searchSource,
}: Props): ReactNode {
  const { component } = useComponentInfo<FilesKind>()
  const { id: tabId, state } = component
  const { directory } = state
  const view = { ...DEFAULT_VIEW, ...state.view }
  const order = useOrder(view)
  const lifetime = trees.get(tabId)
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
    if (event.key !== 'Escape' || lifetime?.stopExpanding === undefined) return
    event.preventDefault()
    event.stopPropagation()
    lifetime.stopExpanding()
  }
  const onEditingKey = (event: KeyboardEvent<HTMLElement>): void => {
    const isInField = event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement
    const key = event.defaultPrevented || isInField ? undefined : editingKey(event)
    const tree = key === undefined ? undefined : tabs.menuTree(tabId)
    if (key === undefined || tree === undefined) return
    event.preventDefault()
    runEditingKey(key, tabs.selectedIn(tabId), tree)
  }
  const onPaste = (event: ClipboardEvent<HTMLElement>): void => {
    const isInField = event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement
    if (isInField || directory === undefined) return
    event.preventDefault()
    void editing?.pasteIncoming(incomingFiles(event.clipboardData), folderFor(tabs.selectedIn(tabId), directory))
  }
  const onExpandAll = useCallback((path: string): void => { tabs.expandAll(tabId, path) }, [tabs, tabId])
  const dropping = useTreeDropping({
    directory: directory ?? '', drag, t, controls: () => lifetime?.controls,
    onDrop: (dragged, into, mode) => { void editing?.drop(dragged, into, mode) },
  })
  const onPlace = useKeptPlace(useCallback((place: FileBrowserPlace): void => {
    if (directory !== undefined) tabs.keepPlace(tabId, directory, place)
  }, [tabs, tabId, directory]))

  useEffect(() => {
    if (lifetime === undefined) return undefined
    lifetime.chooseFolder = pick
    lifetime.anchor = () => questionAnchor(root.current)
    return () => {
      lifetime.chooseFolder = undefined
      lifetime.anchor = undefined
    }
  }, [lifetime, pick])
  useEffect(() => search?.registerFind(tabId, () => { tabs.find(tabId) }), [search, tabs, tabId])
  useEffect(() => root.current === null ? undefined : followScrolling(root.current), [])

  const header = useCallback((controls?: FileBrowserControls): ReactNode => (
    <>
      <ControlsHeld lifetime={lifetime} controls={controls} />
      <div className={css.top} {...directoryMenu} tabIndex={undefined}>
        <button type="button" className={directory === undefined ? css.folder : `${css.folder} ${css.chosen}`} data-oa-files-folder title={directory}
          aria-label={directory === undefined ? undefined : t('change', { directory })} onClick={pick}>
          <Icon name={directory === undefined ? 'lucide/folder' : 'lucide/folder-open'} size={ICON_PX} />
          <span className={css.name}>{directory === undefined ? t('choose') : workspaceTitleOf(directory) || directory}</span>
          {directory === undefined ? null : <Icon name="lucide/chevron-down" size={CHEVRON_PX} />}
        </button>
        <button type="button" className={css.barButton} data-oa-files-search title={t('search')} aria-label={t('search')}
          disabled={controls === undefined} aria-expanded={controls?.isSearchOpen === true} onClick={controls?.toggleSearch}>
          <Icon name="lucide/search" size={ICON_PX} />
        </button>
      </div>
      {notice === undefined ? null : <p className={css.notice} role="alert">{notice}</p>}
    </>
  ), [lifetime, directoryMenu, directory, notice, pick, t])
  // A closed tab may be drawn once more before the canvas takes its body away.
  if (lifetime === undefined) return null
  const drawTree = (shown: string): ReactNode => (
    <div className={css.tree} {...directoryMenu} tabIndex={undefined} onKeyDownCapture={onStopKey} onKeyDown={onEditingKey}
      onPaste={onPaste} {...dropping.handlers}
      data-drop={dropping.into === shown ? 'all' : undefined} data-docked={job !== undefined || editingNotice !== undefined || undefined}>
      {renderFactorySlot('files.browser', {
        id: tabId, signal: lifetime.signal, directory: shown, current, header, order, isCompact: view.isCompact, leftOut: LEFT_OUT,
        naming: namingField, dimmed, onRename, colors, isDraggable: true, dropInto: dropping.into, onExpandAll,
        startAt: { expanded: state.expanded ?? [], scrollTop: state.scrollTop ?? 0 }, onPlace, menuTarget,
        onOpen: editor === undefined ? undefined : openFiles,
      }, { fallback: <>{header()}<p className={css.hint} role="alert">{t('unavailable')}</p></> })}
      {editing !== undefined && <EditingDock job={job} notice={editingNotice} editing={editing} t={t} />}
      {question !== undefined && <TakenCard question={question} t={t} />}
      {dropping.words}
    </div>
  )
  return (
    <section ref={root} className={`${V1_TOKENS_CLASS} ${QUIET_SCROLL_CLASS} ${css.root}`} data-oa-files={directory ?? ''}
      {...directory === undefined ? { ...directoryMenu, tabIndex: undefined } : {}}>
      {directory === undefined
        ? (
          <>
            {header()}
            <EmptyTab recent={recent} drag={drag} open={onPicked} forget={forget} refuse={setNotice} t={t} />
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
