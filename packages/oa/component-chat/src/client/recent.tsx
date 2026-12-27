/**
 * The session catalog and the session list drawn from it (spec 3-11): the Sessions panel and the new card's
 * "Recent sessions" picker show the same list, grouped by workspace, filtered by state and by the typed text.
 * @module
 */
import { useCallback, useMemo, useState, useSyncExternalStore, type ChangeEvent } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-ui-session-status/client'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import { workspaceDisplayTitle } from '@deepseek-ai/dsh-api-workspace-controller/default-workspace'
import { abbreviateHomePath } from '@deepseek-ai/dsh-util-workspace-path'
import { TextSearchIndex } from '@deepseek-ai/dsh-util-text-search'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { toOaSessionId } from '@openatelier/chat-content-embedded/session-ids'
import { relativeTime } from '@openatelier/shell/client/relative-time'
import type { ImportableSession } from '@openatelier/agent-contracts/public'
import type { CanvasSessions } from './sessions.ts'
import { TakeOver } from './take-over.tsx'
import { observe } from './targets.ts'
import { Icon } from '@openatelier/ui-brand/client/icons'
import { ChatIcon } from './icons.tsx'
import css from './Recent.module.css'

/** Row icons are 16 px (演示页 .row .ic). */
const ROW_ICON_SIZE = 16

/** One listed Session. */
export interface SessionRow {
  readonly id: SessionId
  readonly title: string
  /** Groups the list: the workspace id, or the working directory of a Session outside every workspace. */
  readonly group: string
  /** The workspace's stored title; the list shows the default workspace under its localized name. */
  readonly workspace: string
  /** The workspace directory, home-rooted paths written with `~`. */
  readonly path: string
  readonly updatedAt: number
  readonly archived: boolean
  readonly running: boolean
  readonly unread: boolean
  /** Already shown on this canvas, so opening it brings that card into view. */
  readonly present: boolean
}

/** The list's state filters (演示页 07-浮层.js SESSION_FILTERS); "all" leaves archived Sessions out. */
export const SESSION_FILTERS = ['all', 'running', 'unread', 'archived'] as const
export type SessionFilter = typeof SESSION_FILTERS[number]

const FILTER_TESTS: Record<SessionFilter, (row: SessionRow) => boolean> = {
  all: row => !row.archived,
  running: row => !row.archived && row.running,
  unread: row => !row.archived && row.unread,
  archived: row => row.archived,
}

/** The workspace a listed Session is grouped under. */
interface WorkspaceOwner { readonly id: string; readonly title: string; readonly path: string }

/**
 * The Session catalog every list and the Sessions button read, with the actions a row offers.
 * @param ctx - plugin scope with the Session, workspace and status services.
 * @param sessions - the canvas's open Sessions and its placement policy.
 * @returns the observed rows, unread count and current Session, unarchiving and opening.
 */
export function recentSessions(ctx: Context, sessions: CanvasSessions) {
  const status = ctx.uiSession.sessionStatus
  const rows = observe([ctx.sessions.list, ctx.agentSessions.sessions, ctx.workspaces.list, sessions.sessionsOnCanvas, status], () => {
    const list = ctx.sessions.list.getSnapshot()
    const workspaces = ctx.workspaces.list.getSnapshot()
    const states = status.getSnapshot()
    const agentSessions = ctx.agentSessions.sessions.getSnapshot()
    const owners = new Map<SessionId, WorkspaceOwner>()
    const byPath = new Map<string, WorkspaceOwner>()
    for (const item of workspaces.items) {
      const owner = { id: item.workspaceId, title: item.title || item.path, path: item.path }
      byPath.set(item.path, owner)
      for (const id of item.sessionIds) owners.set(id, owner)
    }
    const archived = new Set(workspaces.archivedSessionIds)
    const home = ctx.remote.$host.home
    const result: SessionRow[] = []
    for (const id of list.ids) {
      const summary = list.byId[id]
      if (!summary || summary.blank) continue
      const cwd = summary.cwd ?? ''
      const agentSession = agentSessions.get(id)
      // A subagent looked at is found where its conversation is.
      if (agentSession !== undefined && summary.origin === 'subagent') continue
      // DSH files its own Sessions under their workspace; one of another agent belongs to the workspace of its directory.
      const owner = agentSession === undefined ? owners.get(id) : byPath.get(cwd)
      const state = states.get(id)
      result.push({
        id, updatedAt: summary.updatedAt, title: summary.displayTitle,
        group: owner?.id ?? cwd, workspace: owner?.title ?? cwd, path: abbreviateHomePath(owner?.path ?? cwd, home),
        archived: agentSession?.archived ?? archived.has(id), running: state?.running ?? summary.running,
        unread: state?.completionUnread ?? false,
        present: sessions.sessionsOnCanvas.getSnapshot().has(toOaSessionId(id)),
      })
    }
    result.sort((left, right) => right.updatedAt - left.updatedAt)
    return result
  })
  // Archived Sessions are out of sight in the list, so they do not turn the Sessions button's arc. Without the backend
  // nobody knows which still run, so it does not turn either, as the cards put away 「执行中」 (S16 一).
  const link = ctx.hostStatus.local.status
  const anyRunning = observe([rows, link], () => {
    const isHostLinked = link.getSnapshot().state === 'connected'
    return isHostLinked && rows.getSnapshot().some(FILTER_TESTS.running)
  })
  return {
    rows,
    anyRunning,
    /** The Session the user is working in, marked in the list (演示页 .row.sel). */
    current: ctx.uiSession.surfaces.commandTarget,
    async restore(id: SessionId) {
      await ctx.uiWorkspace.unarchiveSession(id)
      const entries = ctx.agentSessions.sessions
      if (!entries.getSnapshot().get(id)?.archived) return
      await new Promise<void>((resolve) => {
        const stop = entries.subscribe(() => {
          if (entries.getSnapshot().get(id)?.archived) return
          stop()
          resolve()
        })
      })
    },
    open: sessions.openRecent.bind(sessions),
    /** Whether an agent has conversations from outside this app that can go on here. */
    canTakeOver: observe([ctx.agentSessions.agents], () =>
      ctx.agentSessions.agents.getSnapshot().some(agent => agent.capabilities.includes('import'))),
    agents: ctx.agentSessions.agents,
    importable: () => ctx.agentSessions.importable(),
    takeOver: (found: ImportableSession) => ctx.agentSessions.takeOver(found),
  }
}

type Copy = PropsLocale<'oaChat'>
/** The catalog a list is drawn from. */
export type Recent = ReturnType<typeof recentSessions>

/** Workspace groups folded shut in one list; the Sessions panel keeps its own across closing and reopening. */
export type GroupFolds = SnapshotStore<ReadonlySet<string>>

/** @returns an empty set of folded groups. */
export function groupFolds(): GroupFolds {
  return createSnapshotStore<ReadonlySet<string>>(new Set())
}

function toggleFold(folds: GroupFolds, key: string): void {
  const next = new Set(folds.getSnapshot())
  if (next.has(key)) next.delete(key)
  else next.add(key)
  folds.set(next)
}

interface SessionGroup {
  readonly key: string
  readonly workspace: string
  readonly path: string
  readonly rows: SessionRow[]
}

/** Group rows by workspace in the order each workspace first appears, which is most recent activity first. */
function groupRows(rows: readonly SessionRow[]): SessionGroup[] {
  const groups = new Map<string, SessionGroup>()
  for (const row of rows) {
    const group = groups.get(row.group) ?? { key: row.group, workspace: row.workspace, path: row.path, rows: [] }
    group.rows.push(row)
    groups.set(row.group, group)
  }
  return [...groups.values()]
}

/** Copy keys of the weekdays in `Date.getDay` order, Sunday first. */
const WEEKDAY_KEYS = [
  'time.weekday.0', 'time.weekday.1', 'time.weekday.2', 'time.weekday.3', 'time.weekday.4', 'time.weekday.5', 'time.weekday.6',
] as const

/** Month and day are written with two digits (冻结稿 12-12). */
function twoDigits(value: number): string {
  return String(value).padStart(2, '0')
}

/** The row's trailing text: "running" while busy, otherwise when it last changed. */
function rowTime(t: Copy['t'], row: SessionRow, now: number): string {
  return row.running ? t('state.running') : timeText(t, row.updatedAt, now)
}

/**
 * Say when something last changed.
 * @param t - copy of this package.
 * @param at - the time.
 * @param now - the present.
 * @returns the words.
 */
export function timeText(t: Copy['t'], at: number, now: number): string {
  const time = relativeTime(at, now)
  switch (time.kind) {
    case 'now': return t('time.now')
    case 'minutes': return t('time.minutes', { n: time.n })
    case 'hours': return t('time.hours', { n: time.n })
    case 'yesterday': return t('time.yesterday')
    case 'weekday': return t(WEEKDAY_KEYS[time.day] ?? 'time.weekday.0')
    case 'date': return `${twoDigits(time.month)}-${twoDigits(time.day)}`
    case 'fullDate': return `${String(time.year)}-${twoDigits(time.month)}-${twoDigits(time.day)}`
  }
}

function RowIcon({ row }: { readonly row: SessionRow }) {
  if (row.running) return <Icon name='spinner' className={css.spinner} />
  if (row.archived) return <Icon name='oi/general/archive' />
  return <ChatIcon size={ROW_ICON_SIZE} />
}

interface ListProps extends Copy {
  readonly recent: Recent
  readonly close: () => void
  /** Folded groups to keep beyond this list's lifetime; without it the list folds for as long as it is shown. */
  readonly folds?: GroupFolds
}

/**
 * The session list: the filter field (focused on open), the state tabs and the rows grouped by workspace, each
 * group folding shut from its header. The typed text narrows by title and workspace.
 * @param props - the catalog, closing, folds and copy.
 * @returns the list.
 */
export function RecentSessions({ t, recent, close, folds: keptFolds }: ListProps) {
  // eslint-disable-next-line typescript/unbound-method -- Stable callbacks do not use this.
  const stored = useSyncExternalStore(recent.rows.subscribe, recent.rows.getSnapshot)
  const defaultWorkspace = t('defaultWorkspace')
  const rows = useMemo(
    () => stored.map(row => ({ ...row, workspace: workspaceDisplayTitle(row.workspace, defaultWorkspace) })),
    [stored, defaultWorkspace],
  )
  // eslint-disable-next-line typescript/unbound-method -- Stable callbacks do not use this.
  const current = useSyncExternalStore(recent.current.subscribe, recent.current.getSnapshot)
  const [text, setText] = useState('')
  const [filter, setFilter] = useState<SessionFilter>('all')
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string>()
  const [ownFolds] = useState(groupFolds)
  const folds = keptFolds ?? ownFolds
  // eslint-disable-next-line typescript/unbound-method -- Stable callbacks do not use this.
  const folded = useSyncExternalStore(folds.subscribe, folds.getSnapshot)
  // eslint-disable-next-line typescript/unbound-method -- Stable callbacks do not use this.
  const canTakeOver = useSyncExternalStore(recent.canTakeOver.subscribe, recent.canTakeOver.getSnapshot)
  const [isTakingOver, setTakingOver] = useState(false)
  const leaveTakeOver = useCallback(() => { setTakingOver(false) }, [])
  const query = text.trim()
  const change = useCallback((event: ChangeEvent<HTMLInputElement>) => { setText(event.currentTarget.value) }, [])
  const index = useMemo(() => new TextSearchIndex(rows, row => ({ fuzzy: [row.title, row.workspace] })), [rows])
  const typed = useMemo(() => query ? index.search(query) : rows, [rows, query, index])
  const groups = useMemo(() => groupRows(typed.filter(FILTER_TESTS[filter])), [typed, filter])
  const now = Date.now()

  const run = async (action: () => Promise<void>) => {
    if (busy) return
    setBusy(true)
    setFailure(undefined)
    try {
      await action()
    } catch (error) {
      setFailure(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }
  const pick = async (id: SessionId) => {
    if (await recent.open(id)) close()
  }
  const emptyNote = query ? t('noMatch', { query }) : t('emptyFilter')

  if (isTakingOver) return <TakeOver t={t} recent={recent} close={close} back={leaveTakeOver} />
  return <section className={css.list} aria-label={t('recent')}>
    <label className={css.search}>
      <Icon name='general/search' size={14} />
      <input type="search" value={text} aria-label={t('filter')} placeholder={t('filter')} spellCheck={false} autoFocus onChange={change} />
    </label>
    <div className={css.filters} role="group" aria-label={t('filters')}>
      {SESSION_FILTERS.map(key => <button key={key} type="button" aria-pressed={filter === key} onClick={() => { setFilter(key) }}>
        {t(`filter.${key}`)}
        {key !== 'all' && <span className={css.filterCount}>{rows.filter(FILTER_TESTS[key]).length}</span>}
      </button>)}
    </div>
    {canTakeOver && <button type="button" className={css.takeOver} onClick={() => { setTakingOver(true) }}>
      <Icon name='lucide/terminal' size={14} />{t('takeOver.open')}
    </button>}
    {failure && <div role="alert" className={css.note}>{failure}</div>}
    <div className={css.rows}>
      {groups.length === 0 && <div role="status" className={css.empty}>{emptyNote}</div>}
      {groups.map(group => <div key={group.key} role="group" aria-label={group.workspace}>
        <button type="button" className={css.groupRow} aria-expanded={!folded.has(group.key)}
          onClick={() => { toggleFold(folds, group.key) }}>
          <span className={css.chevron}><Icon name='general/chevronDown' size={12} /></span>
          <span className={css.folder}><Icon name='nodes/folder' /></span>
          <span className={css.label}>{group.workspace}</span>
          {group.path !== group.workspace && <span className={css.hint}>{group.path}</span>}
        </button>
        {!folded.has(group.key) && group.rows.map(row => <div key={row.id} className={css.rowLine}>
          <button type="button" disabled={busy} className={css.row} data-archived={row.archived} data-session-row=''
            aria-current={row.id === current}
            onClick={() => { void run(() => pick(row.id)) }}>
            <span className={css.icon}><RowIcon row={row} /></span>
            {row.unread && <span className={css.unread} aria-label={t('unread')} />}
            <span className={css.label}>{row.title}</span>
            <span className={css.meta}>
              {row.present && <Icon name='general/locate' size={13} label={t('locate')} />}
              {rowTime(t, row, now)}
            </span>
          </button>
          {row.archived && <button type="button" disabled={busy} className={css.restore}
            onClick={() => {
              void run(async () => {
                await recent.restore(row.id)
                await pick(row.id)
              })
            }}>{t('restore')}</button>}
        </div>)}
      </div>)}
    </div>
  </section>
}
