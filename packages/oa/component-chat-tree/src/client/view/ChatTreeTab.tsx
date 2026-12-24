/**
 * The body of one 「对话树目录」 tab (对话规格 第 3 节): it subscribes to that tab's tree model and sends it commands;
 * the forest, the sections, what each row says and which commands it offers are the model's. Drawn after v1's last
 * agent tree in v1's colour tokens (V1_TOKENS_CLASS on its root).
 * @module
 */
import {
  useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type KeyboardEvent, type ReactNode,
} from 'react'
import type { ShortcutCatalogEntry, ShortcutCommandId } from '@deepseek-ai/dsh-client-shortcuts/client'
import type {
  HostObservable, PropsLocale, PropsRenderFactories, PropsRenderSlots, PropsRuntime, TranslateNS,
} from '@deepseek-ai/dsh-client-ui-slots/client'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { PickOptions } from '@openatelier/file-picker/client/contract'
import { toDshSessionId } from '@openatelier/chat-content-embedded/session-ids'
import { openTargetOf, resolveTreeKey, type Command, type TreeKey, type ProjectId, type TreeRow, type TreeSnapshot, type TreeModel } from '@openatelier/chat-tree-model'
import { V1_TOKENS_CLASS } from '@openatelier/ui-brand/client/v1-tokens'
import type { ComponentId } from '@openatelier/canvas/client/contract'
import type { TreeRegistry } from '../adapter/index.ts'
import type { PendingOpen, TreeLinks } from '../adapter/links.ts'
import { DetailCard } from './DetailCard.tsx'
import { PopupMenu } from './PopupMenu.tsx'
import { STEP_CAP_LEVEL, type RowEnv } from './rows.tsx'
import { treeMenuOf, type TreeMenu } from './tree-menu.ts'
import { ROW_PX, SECTION_GAP_PX, TreeList } from './TreeList.tsx'
import { TreeFooter, TreeStrips } from './TreeStrips.tsx'
import { TreeTop } from './TreeTop.tsx'
import css from './tree.module.css'

type Translate = TranslateNS<'oaChatTree'>

/** What the registration hands every tab body besides the canvas's own props. */
export interface ChatTreeInjected {
  readonly registry: TreeRegistry
  /**
   * @param id - a tree tab.
   * @returns where its conversations open.
   */
  readonly linksOf: (id: ComponentId) => TreeLinks
  readonly legacyItems: HostObservable<boolean>
  readonly shortcutCatalog: HostObservable<readonly ShortcutCatalogEntry[]>
  /**
   * Ask for a folder in the file picker.
   * @param options - what the dialog says, and the folders it does not take.
   * @returns the folder's absolute path; undefined when the user cancelled.
   */
  readonly pickFolder: (options: Pick<PickOptions, 'title' | 'confirmLabel' | 'disabled'>) => Promise<string | undefined>
}

type Slots = PropsRenderSlots<'sidebar.session.row.trailing'>

type Props = PropsRuntime<'canvas.component.body'> & PropsRenderFactories & Slots & PropsLocale<'oaChatTree'> & ChatTreeInjected

/** What the drawn tree needs: its model, the slot, the dictionary, the key table and the file picker. */
export type TreeViewProps = Slots & PropsLocale<'oaChatTree'> & {
  readonly legacyMenu?: PropsRenderFactories['renderFactorySlot'] | undefined
  readonly model: TreeModel
  readonly links: TreeLinks
  readonly shortcutCatalog: ChatTreeInjected['shortcutCatalog']
  readonly pickFolder: ChatTreeInjected['pickFolder']
}

/** The pointer rests this long on a row before where it opens lights on the canvas, */
const POINT_REST_MS = 250
/** and this long before its detail card shows (3.4). */
const DETAIL_REST_MS = 650
/** How often the row times are written again; 「刚刚」 turns into 「1 分钟」 within it. */
const CLOCK_TICK_MS = 30_000
/** While offline the retry countdown goes by the second (3.11). */
const OFFLINE_TICK_MS = 1000
/** The first load shows grey bars only after this long, so a quick one does not flash (对话规格 第 2 节). */
const SKELETON_DELAY_MS = 300
/** The grey bars' widths, varied like rows of titles (v2 draft tSkeleton). */
const SKELETON_WIDTHS = ['62%', '78%', '54%', '70%', '46%', '66%'] as const

/** Display checks follow the current snapshot, including a save that finishes while the menu is open. */
type OpenMenu = {
  readonly label: string
  readonly at: { readonly x: number; readonly y: number }
} & ({ readonly key: TreeKey; readonly menu: TreeMenu } | { readonly key: null })

/** The row the pointer rests on, once the rest has lasted. */
interface Resting {
  readonly key: TreeKey
  readonly row: HTMLElement
}

function useNow(tickMs: number): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => { setNow(Date.now()) }, tickMs)
    return () => { clearInterval(timer) }
  }, [tickMs])
  return now
}

/** True once `isOn` has held for `delayMs` without a break. */
function useDelayed(isOn: boolean, delayMs: number): boolean {
  const [isShown, setShown] = useState(false)
  useEffect(() => {
    if (!isOn) {
      setShown(false)
      return undefined
    }
    const timer = setTimeout(() => { setShown(true) }, delayMs)
    return () => { clearTimeout(timer) }
  }, [isOn, delayMs])
  return isShown
}

function SearchSummary({ snapshot, t }: { readonly snapshot: TreeSnapshot; readonly t: Translate }) {
  if (snapshot.overflow) return <div className={css.searchFoot}>{t('search.limit')}</div>
  if (!snapshot.matches) return <div className={css.noResult}>{t('search.none', { query: snapshot.search?.query ?? '' })}</div>
  return <div className={css.searchFoot}>{t('search.count', { count: snapshot.matches })}</div>
}

function TreeSkeleton() {
  return <>{SKELETON_WIDTHS.map(width => <div key={width} data-skeleton="" className={css.skeleton}><i style={{ width }} /></div>)}</>
}

function useTreeSnapshot(model: TreeModel): TreeSnapshot {
  const subscribe = useCallback((listener: () => void) => model.subscribe(listener), [model])
  const getSnapshot = useCallback(() => model.getSnapshot(), [model])
  return useSyncExternalStore(subscribe, getSnapshot)
}

/** What the pointer is on, and where the detail card and the canvas are told of it. */
interface Rest {
  readonly resting: Resting | undefined
  readonly rest: (key: TreeKey | null, row: HTMLElement | null) => void
  readonly pointNew: (isOn: boolean) => void
}

/**
 * The row the pointer rests on: where it opens lights first, then its detail card shows; both go at once when it leaves.
 * @param links - where the tab's conversations open.
 * @param openOf - what pressing a row opens; undefined when it opens nothing.
 * @returns the resting row and the functions the rows and 「新对话」 report the pointer to.
 */
function useRest(links: TreeLinks, openOf: (key: TreeKey) => PendingOpen | undefined): Rest {
  const [resting, setResting] = useState<Resting>()
  const timers = useRef<readonly ReturnType<typeof setTimeout>[]>([])
  const leave = useCallback(() => {
    for (const timer of timers.current) clearTimeout(timer)
    timers.current = []
    links.point(undefined)
  }, [links])
  const pointSoon = useCallback((open: PendingOpen) =>
    setTimeout(() => { links.point(open) }, POINT_REST_MS), [links])
  const rest = useCallback((key: TreeKey | null, row: HTMLElement | null) => {
    leave()
    setResting(undefined)
    if (key === null || row === null) return
    const open = openOf(key)
    const showDetail = setTimeout(() => { setResting({ key, row }) }, DETAIL_REST_MS)
    timers.current = open === undefined ? [showDetail] : [showDetail, pointSoon(open)]
  }, [leave, openOf, pointSoon])
  const pointNew = useCallback((isOn: boolean) => {
    leave()
    if (isOn) timers.current = [pointSoon({})]
  }, [leave, pointSoon])
  useEffect(() => leave, [leave])
  return { resting, rest, pointNew }
}

function bindingFor(event: KeyboardEvent, catalog: readonly ShortcutCatalogEntry[]): ShortcutCommandId | undefined {
  return catalog.find(({ binding }) => binding && !binding.secondCode && binding.code === event.code
    && binding.modifiers.includes('control') === event.ctrlKey
    && binding.modifiers.includes('alt') === event.altKey
    && binding.modifiers.includes('meta') === event.metaKey
    && binding.modifiers.includes('shift') === event.shiftKey)?.id
}

/**
 * The tab's body: the tree of this tab, found by its component, drawn by TreeView.
 * @param props - the canvas's body props, the row-trailing slot, the dictionary and what the registration injects.
 * @returns the tab's content.
 */
export function ChatTreeTab({
  useComponentInfo, renderSlot, renderFactorySlot, t, registry, linksOf, shortcutCatalog, legacyItems, pickFolder,
}: Props): ReactNode {
  const info = useComponentInfo<'openatelier.chat-tree'>()
  const model = registry.treeFor(info.component.id)
  const links = useMemo(() => linksOf(info.component.id), [linksOf, info.component.id])
  // The registry writes this tab's state through the canvas's write entry, which only the mounted body holds.
  useEffect(() => registry.bind(info), [registry, info])
  const subscribeLegacy = useCallback((listener: () => void) => legacyItems.subscribe(listener), [legacyItems])
  const hasLegacy = useSyncExternalStore(subscribeLegacy, () => legacyItems.getSnapshot())
  return (
    <TreeView legacyMenu={hasLegacy ? renderFactorySlot : undefined} model={model} links={links}
      renderSlot={renderSlot} t={t} shortcutCatalog={shortcutCatalog} pickFolder={pickFolder} />
  )
}

/**
 * The drawn tree, from its model alone, so the gallery draws it without a canvas.
 * @param props - the model, the slot, the dictionary, the key table and the file picker.
 * @returns the tree.
 */
export function TreeView({ model, links, renderSlot, t, shortcutCatalog, legacyMenu, pickFolder }: TreeViewProps): ReactNode {
  const snapshot = useTreeSnapshot(model)
  const isOffline = snapshot.connection.phase === 'offline'
  const isSkeleton = useDelayed(snapshot.connection.phase === 'loading', SKELETON_DELAY_MS)
  const now = useNow(isOffline ? OFFLINE_TICK_MS : CLOCK_TICK_MS)
  const subscribeCatalog = useCallback((listener: () => void) => shortcutCatalog.subscribe(listener), [shortcutCatalog])
  const readCatalog = useCallback(() => shortcutCatalog.getSnapshot(), [shortcutCatalog])
  const catalog = useSyncExternalStore(subscribeCatalog, readCatalog)
  // Held in state, not only a ref: the list measures it in its first layout effect, which runs before a ref is set.
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null)
  // The ring shows only while the keys lead, as in v1: a press with the pointer keeps the place but hides the ring.
  const [isKeyboardLed, setKeyboardLed] = useState(false)
  const selecting = snapshot.selection !== null
  const confirming = snapshot.confirmation !== null
  useEffect(() => {
    if (selecting && !confirming) scroller?.focus({ preventScroll: true })
  }, [scroller, selecting, confirming])
  const [menu, setMenu] = useState<OpenMenu>()
  const searchInput = useRef<HTMLInputElement>(null)
  const searching = snapshot.search !== null
  const archived = snapshot.archive !== null
  useEffect(() => {
    if (archived) scroller?.focus({ preventScroll: true })
  }, [archived, scroller])
  useEffect(() => {
    if (searching) searchInput.current?.focus()
  }, [searching])
  const openOf = useCallback((key: TreeKey): PendingOpen | undefined => {
    if (model.getSnapshot().selection) return undefined
    const index = model.indexOf(key)
    const row = model.rows(index, index + 1)[0]
    const target = row && openTargetOf(row)
    return target && { target }
  }, [model])
  const { resting, rest, pointNew } = useRest(links, openOf)
  const send = useCallback((command: Command) => { void model.dispatch(command) }, [model])
  const pickProject = useCallback(async (replace?: ProjectId): Promise<void> => {
    const { projects, state } = model.getSnapshot()
    const reason = t('picker.added')
    const path = await pickFolder({
      title: t(replace === undefined ? 'section.addProject' : 'picker.relocate'),
      confirmLabel: t(replace === undefined ? 'section.addProject' : 'picker.use'),
      disabled: projects.filter(project => state.projects.includes(project.id)).map(project => ({ path: project.path, reason })),
    })
    if (path !== undefined) send(replace === undefined ? { type: 'directory', path } : { type: 'directory', path, replace })
  }, [model, pickFolder, send, t])
  useEffect(() => model.onEvent((event) => {
    if (event.type === 'pickDirectory') void pickProject(event.replace)
    if (event.type === 'focusSearch') searchInput.current?.focus()
  }), [model, pickProject])
  const openRowMenu = useCallback((key: TreeKey, at: OpenMenu['at']): void => {
    const index = model.indexOf(key)
    const row = model.rows(index, index + 1)[0]
    if (row === undefined) return
    rest(null, null)
    const next = treeMenuOf(model.menu(key), row, { t, projects: snapshot.projects, links })
    setMenu(next.entries.length ? { label: t('menu.of', { name: rowName(row, t) }), key, at, menu: next } : undefined)
  }, [model, links, rest, t, snapshot.projects])
  const openDisplayMenu = useCallback((at: OpenMenu['at']): void => {
    rest(null, null)
    if (model.menu('display').length) setMenu({ key: null, label: t('top.display'), at })
  }, [model, rest, t])
  const shown = menu?.key === null
    ? treeMenuOf(model.menu('display'), 'display', { t, projects: snapshot.projects })
    : menu?.menu
  const watchedKey = menu?.key
  useEffect(() => {
    if (!watchedKey) return undefined
    const row = model.rows(model.indexOf(watchedKey), model.indexOf(watchedKey) + 1)[0]
    if (!row) {
      setMenu(undefined)
      return undefined
    }
    return model.watchMenu(watchedKey, (groups) => {
      const look = {
        legacy: (id: Parameters<typeof toDshSessionId>[0]) => legacyMenu?.('workspace.session.menu', {
          target: { kind: 'session', value: { sessionId: toDshSessionId(id), displayTitle: rowName(row, t) } },
          dismiss: () => { setMenu(undefined) },
        }),
        t, projects: snapshot.projects, links,
      }
      const next = treeMenuOf(groups, row, look)
      setMenu((current) => {
        if (current?.key !== watchedKey) return current
        return next.entries.length ? { ...current, menu: next } : undefined
      })
    })
  }, [watchedKey, model, links, t, snapshot.projects, legacyMenu])
  const closeMenu = useCallback(() => {
    links.point(undefined)
    setMenu(undefined)
  }, [links])
  const choose = useCallback((id: string): void => {
    const command = shown?.commands.get(id)
    closeMenu()
    if (command !== undefined) send(command)
  }, [shown, closeMenu, send])
  const opens = shown?.opens
  const pointItem = useCallback((id: string | undefined): void => {
    links.point(id === undefined ? undefined : opens?.get(id))
  }, [links, opens])
  const pressKey = useCallback((event: KeyboardEvent<HTMLElement>, scope: 'tree' | 'row' | 'edit' | 'search'): void => {
    if (menu) return
    setKeyboardLed(true)
    const input = {
      code: event.code, commandId: bindingFor(event, catalog), control: event.ctrlKey,
      key: event.key, shift: event.shiftKey, primary: event.metaKey, alt: event.altKey,
      composing: event.nativeEvent.isComposing, scope,
    } as const
    const resolved = resolveTreeKey(input, snapshot)
    if (resolved === undefined) return
    event.preventDefault()
    event.stopPropagation()
    if (resolved.type !== 'menu') {
      send(resolved)
      return
    }
    if (selecting) return
    const element = scroller?.querySelector<HTMLElement>(`[data-key="${CSS.escape(resolved.key)}"]`)
    const box = element?.getBoundingClientRect()
    if (box !== undefined) openRowMenu(resolved.key, { x: box.left, y: box.bottom })
  }, [menu, catalog, snapshot, send, scroller, openRowMenu])
  const pressSearchKey = useCallback((event: KeyboardEvent<HTMLInputElement>) => { pressKey(event, 'search') }, [pressKey])
  const env: Omit<RowEnv, 'flashing'> = {
    selecting,
    t,
    now,
    focus: isKeyboardLed ? snapshot.focus : null,
    lit: litRow(snapshot, menu !== undefined),
    searching,
    projects: snapshot.projects,
    showProject: snapshot.state.preferences.showProject,
    archived,
    menuOn: menu?.key ?? null,
    editing: snapshot.editing,
    send,
    openMenu: openRowMenu,
    rest,
    renderTrailing: sessionId => renderSlot('sidebar.session.row.trailing', { sessionId: toDshSessionId(sessionId) }),
  }
  const restingDetail = snapshot.editing || snapshot.confirmation || resting === undefined ? undefined : model.detail(resting.key)
  return (
    <div
      className={`${V1_TOKENS_CLASS} ${css.tree}`}
      style={{ '--tree-row': `${ROW_PX}px`, '--tree-section-gap': `${SECTION_GAP_PX}px`, '--tree-step-cap': STEP_CAP_LEVEL } as CSSProperties}
    >
      <TreeStrips snapshot={snapshot} now={now} t={t} send={send} />
      <TreeTop
        searchInput={searchInput}
        onSearchKey={pressSearchKey}
        displayOpen={menu?.key === null}
        snapshot={snapshot}
        t={t}
        send={send}
        openDisplayMenu={openDisplayMenu}
        pointNew={pointNew}
      />
      <div
        ref={setScroller}
        className={css.body}
        tabIndex={0}
        data-dim={isOffline}
        onKeyDown={(event) => {
          if (event.target instanceof HTMLInputElement) pressKey(event, 'edit')
          else if (event.target === event.currentTarget) pressKey(event, 'tree')
          else if (!(event.target instanceof HTMLButtonElement)) pressKey(event, 'row')
        }}
        onFocus={(event) => { setKeyboardLed(event.target.matches(':focus-visible')) }}
        onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setKeyboardLed(false) }}
        onPointerDown={() => { setKeyboardLed(false) }}
        onScroll={() => { rest(null, null) }}
      >
        {isSkeleton
          ? <TreeSkeleton />
          : <TreeArea model={model} rowCount={snapshot.rowCount} focus={env.focus} scroller={scroller} env={env} />}
        {snapshot.search && snapshot.search.query !== '' && <SearchSummary snapshot={snapshot} t={t} />}
      </div>
      <TreeFooter model={model} snapshot={snapshot} t={t} send={send} />
      {restingDetail === undefined || resting === undefined
        ? null
        : <DetailCard detail={restingDetail} row={resting.row} title={rowName(restingDetail.row, t)}
          now={now} t={t} searching={searching} links={links} />}
      {menu === undefined || !shown?.entries.length
        ? null
        : <PopupMenu label={menu.label} entries={shown.entries} anchor={menu.at} onChoose={choose} onHot={pointItem} onClose={closeMenu} />}
    </div>
  )
}

/** The row that is lit, as one row at most is. */
function litRow({ editing, confirmation, focus }: TreeSnapshot, isMenuOpen: boolean): TreeKey | null {
  if (editing) return editing.key
  if (confirmation?.detach) return brandString<TreeKey>('session:' + (confirmation.ids[0] ?? ''))
  // The row the menu is on has a look of its own.
  return isMenuOpen ? null : focus
}

/** The list, once the element it scrolls in is there. */
function TreeArea(props: Omit<Parameters<typeof TreeList>[0], 'scroller'> & { readonly scroller: HTMLDivElement | null }) {
  const { scroller, ...rest } = props
  return scroller === null ? null : <TreeList {...rest} scroller={scroller} />
}

/** A row's name as menus and the detail card say it. */
function rowName(row: TreeRow, t: Translate): string {
  if (row.type === 'project') return row.project.title
  if (row.type === 'node') return row.title ?? t('row.untitled')
  return ''
}
