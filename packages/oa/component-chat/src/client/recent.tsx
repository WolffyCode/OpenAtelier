import { useCallback, useEffect, useMemo, useState, useSyncExternalStore, type ChangeEvent } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-ui-session-status/client'
import { TextSearchIndex } from '@deepseek-ai/dsh-util-text-search'
import { Button, Checkbox, Input } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ComponentCreateInfo } from '@openatelier/canvas/client/contract'
import { toOaSessionId } from '@openatelier/chat-content-embedded/session-ids'
import type { ChatKind } from '../contract.ts'
import type { CanvasSessions } from './sessions.ts'
import { observe } from './targets.ts'
import css from './Recent.module.css'

// session-controller/src/list.ts maps both failures to gateway/internal. The disabled
// index message originates in session-query-sqlite/src/index.ts.
const SEARCH_UNAVAILABLE = 'session search is unavailable:'
const SEARCH_DISABLED = 'session search is disabled:'

interface Row {
  id: SessionId
  title: string
  workspace: string
  updatedAt: number
  archived: boolean
  present: boolean
}

/** Both pickers read the same catalog and route selected rows through the same placement policy. */
export function recentSessions(ctx: Context, sessions: CanvasSessions) {
  const rows = observe([ctx.sessions.list, ctx.workspaces.list, sessions.sessionsOnCanvas], () => {
    const list = ctx.sessions.list.getSnapshot()
    const workspaces = ctx.workspaces.list.getSnapshot()
    const titles = new Map<SessionId, string>()
    for (const item of workspaces.items) {
      for (const id of item.sessionIds) titles.set(id, item.title || item.path)
    }
    const archived = new Set(workspaces.archivedSessionIds)
    const result: Row[] = []
    for (const id of list.ids) {
      const summary = list.byId[id]
      if (!summary || summary.blank) continue
      result.push({
        id, updatedAt: summary.updatedAt, title: summary.displayTitle, workspace: titles.get(id) ?? summary.cwd ?? '',
        archived: archived.has(id), present: sessions.sessionsOnCanvas.getSnapshot().has(toOaSessionId(id)),
      })
    }
    result.sort((left, right) => right.updatedAt - left.updatedAt)
    return result
  })
  const status = ctx.uiSession.sessionStatus
  // Archived Sessions are out of sight in the list, so their reminders do not count on the island.
  const unreadCount = observe([status, ctx.workspaces.list], () => {
    const archived = new Set(ctx.workspaces.list.getSnapshot().archivedSessionIds)
    let count = 0
    for (const [id, entry] of status.getSnapshot()) {
      if (entry.completionUnread && !archived.has(id)) count += 1
    }
    return count
  })
  return {
    rows,
    unreadCount,
    async search(query: string, signal: AbortSignal) {
      const result = await ctx.sessions.search(query, signal)
      if (result.ok) return result.value.items.map(item => item.sessionId)
      const { code, message } = result.error
      const isDisabled = message.startsWith(SEARCH_UNAVAILABLE) || message.includes(SEARCH_DISABLED)
      if (code === 'gateway/internal' && isDisabled) return []
      throw new Error(message)
    },
    restore: (id: SessionId) => ctx.uiWorkspace.unarchiveSession(id),
    open: sessions.openRecent.bind(sessions),
  }
}

interface RecentProps extends PropsLocale<'oaChat'> {
  recent: ReturnType<typeof recentSessions>
  creation?: ComponentCreateInfo<ChatKind>
  close: () => void
}

export function RecentSessions({ t, recent, creation, close }: RecentProps) {
  // eslint-disable-next-line typescript/unbound-method -- Stable callbacks do not use this.
  const rows = useSyncExternalStore(recent.rows.subscribe, recent.rows.getSnapshot)
  const [text, setText] = useState('')
  const [showArchived, setShowArchived] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string>()
  const [content, setContent] = useState<{ query: string; ids: SessionId[]; failed?: boolean }>()
  const query = text.trim()
  const change = useCallback((event: ChangeEvent<HTMLInputElement>) => { setText(event.currentTarget.value) }, [])
  const index = useMemo(() => new TextSearchIndex(rows, row => ({
    fuzzy: [row.title, row.workspace], substring: [row.id],
  })), [rows])
  useEffect(() => {
    if (!query) return
    const controller = new AbortController()
    const { signal } = controller
    void recent.search(query, signal).then((ids) => {
      if (!signal.aborted) setContent({ query, ids })
    }, (error: unknown) => {
      if (signal.aborted) return
      console.warn('Session content search failed', error)
      setContent({ query, ids: [], failed: true })
    })
    return () => { controller.abort() }
  }, [query, recent])
  const matches = useMemo(() => {
    const local = query ? index.search(query) : rows
    const ordered = new Map(local.map(row => [row.id, row]))
    if (query && content?.query === query) {
      const catalog = new Map(rows.map(row => [row.id, row]))
      for (const id of content.ids) {
        const row = catalog.get(id)
        if (row) ordered.set(id, row)
      }
    }
    return [...ordered.values()].filter(row => showArchived || !row.archived)
  }, [rows, query, index, content, showArchived])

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
    if (await recent.open(id, creation)) close()
  }
  return <section className={css.picker} aria-label={t('recent')}>
    <Input type="search" value={text} aria-label={t('filter')} placeholder={t('filter')} onChange={change} />
    <Checkbox checked={showArchived} label={t('showArchived')} onChange={setShowArchived} />
    {failure && <div role="alert">{failure}</div>}
    {content?.query === query && content.failed && <div role="status">{t('searchFailed')}</div>}
    <div className={css.list}>
      {matches.length === 0 && <div role="status">{t('noResults')}</div>}
      {matches.map(row => <div key={row.id} className={css.row}>
        <button type="button" disabled={busy} className={css.pick} data-archived={row.archived}
          onClick={() => { void run(() => pick(row.id)) }}>
          <span className={css.name}>{row.title}</span>
          <span className={css.workspace}>{row.workspace}</span>
          {row.archived && <span>{t('archived')}</span>}
          {row.present && <svg aria-label={t('locate')} viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor">
            <circle cx="10" cy="10" r="6" /><circle cx="10" cy="10" r="2" /><path d="M10 0v4m0 12v4M0 10h4m12 0h4" />
          </svg>}
        </button>
        {row.archived && <button type="button" disabled={busy} className={css.restore}
          onClick={() => { void run(() => recent.restore(row.id)) }}>{t('restore')}</button>}
      </div>)}
    </div>
    {creation && <Button size="sm" onClick={close}>{t('back')}</Button>}
  </section>
}
