/**
 * The conversation items on the floating island (spec 3-01): Sessions with the unread count, new Session, search.
 * Icons are IntelliJ Platform expui general/add and general/search and OpenIDEA toolwindows/agents, adapted to JSX.
 * See packages/oa/NOTICE.
 * @module
 */
import { useCallback, useState } from 'react'
import { Modal, ShortcutKeys, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, HostObservable, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import { RecentSessions, type recentSessions } from './recent.tsx'
import css from './Island.module.css'

type Copy = PropsLocale<'oaChat'>
type Recent = ReturnType<typeof recentSessions>

/** Effective keycaps of a shortcut command; empty when the command is not bound. */
export type IslandKeys = HostObservable<readonly string[]>

/** Wait before an island tooltip shows, so sweeping across the island stays quiet. */
const TOOLTIP_DELAY_MS = 500
/** Above this the badge shows a plus sign instead of the exact number (演示页 .count stays one or two digits). */
const MAX_SHOWN_UNREAD = 99

function SessionsIcon() {
  return <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden='true'>
    <path d="M6.5 2L7.73 5.27L11 6.5L7.73 7.73L6.5 11L5.27 7.73L2 6.5L5.27 5.27L6.5 2Z" stroke="currentColor" strokeLinejoin="round" />
    <path d="M11.5 9.5L12.2 11.3L14 12L12.2 12.7L11.5 14.5L10.8 12.7L9 12L10.8 11.3L11.5 9.5Z" stroke="currentColor" strokeLinejoin="round" />
  </svg>
}

function AddIcon() {
  return <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden='true'>
    <path fillRule="evenodd" clipRule="evenodd" d="M7.5 1C7.77614 1 8 1.22386 8 1.5V7H13.5C13.7761 7 14 7.22386 14 7.5C14 7.77614 13.7761 8 13.5 8H8V13.5C8 13.7761 7.77614 14 7.5 14C7.22386 14 7 13.7761 7 13.5V8H1.5C1.22386 8 1 7.77614 1 7.5C1 7.22386 1.22386 7 1.5 7H7V1.5C7 1.22386 7.22386 1 7.5 1Z" fill="currentColor" />
  </svg>
}

function SearchIcon() {
  return <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden='true'>
    <circle cx="7" cy="7" r="4.5" stroke="currentColor" />
    <path d="M10.1992 10.2002L13.4992 13.4961" stroke="currentColor" strokeLinecap="round" />
  </svg>
}

/** What the Sessions item injects: the session catalog and the unread count it derives. */
export type IslandSessionsInjected = { readonly recent: Recent; readonly hooks: { readonly unreadCount: HostObservable<number> } }

/**
 * The Sessions item: the agents icon with the unread count in its corner; a click opens the session list.
 * @param props - session catalog, unread count hook and copy.
 * @returns the item and, while open, the session list.
 */
export function IslandSessions({ t, recent, useUnreadCount }: Copy & InjectFace<IslandSessionsInjected>) {
  const unread = useUnreadCount(count => count)
  const [open, setOpen] = useState(false)
  const show = useCallback(() => { setOpen(true) }, [])
  const close = useCallback(() => { setOpen(false) }, [])
  const hasUnread = unread > 0
  const shownUnread = unread > MAX_SHOWN_UNREAD ? `${String(MAX_SHOWN_UNREAD)}+` : String(unread)
  const label = hasUnread ? t('sessionsUnread', { count: unread }) : t('sessions')
  return <>
    <Tooltip label={label} side="bottom" delayMs={TOOLTIP_DELAY_MS}>
      <button type="button" className={css.iconButton} aria-label={label} data-oa-island-sessions='' onClick={show}>
        <SessionsIcon />
        {hasUnread && <span className={css.count} aria-hidden='true'>{shownUnread}</span>}
      </button>
    </Tooltip>
    <Modal open={open} title={t('recent')} closeLabel={t('close')} onClose={close}>
      {open && <RecentSessions recent={recent} close={close} t={t} />}
    </Modal>
  </>
}

/** What the new Session item injects: the start action and the effective keys of the new Session command. */
export type NewSessionInjected = { readonly start: () => void; readonly hooks: { readonly newSessionKeys: IslandKeys } }

/**
 * The new Session item.
 * @param props - start action, keys hook and copy.
 * @returns the plus button.
 */
export function NewSession({ t, start, useNewSessionKeys }: Copy & InjectFace<NewSessionInjected>) {
  const keys = useNewSessionKeys(value => value)
  return <Tooltip label={t('newSession')} shortcutKeys={keys} side="bottom" delayMs={TOOLTIP_DELAY_MS}>
    <button type="button" className={css.iconButton} aria-label={t('newSession')} onClick={start}><AddIcon /></button>
  </Tooltip>
}

/** What the search item injects: the effective keys of the search command. */
export type IslandSearchInjected = { readonly hooks: { readonly searchKeys: IslandKeys } }

/**
 * The search item: magnifier, the word and its keycaps. What it opens waits for the owner's decision (the command
 * palette of spec 2-08 does not exist yet), so the button is drawn without an action.
 * @param props - keys hook and copy.
 * @returns the search button.
 */
export function IslandSearch({ t, useSearchKeys }: Copy & InjectFace<IslandSearchInjected>) {
  const keys = useSearchKeys(value => value)
  return <Tooltip label={t('searchHint')} side="bottom" delayMs={TOOLTIP_DELAY_MS}>
    <button type="button" className={css.search}>
      <SearchIcon />
      <span>{t('search')}</span>
      {keys.length > 0 && <ShortcutKeys keys={keys} className={css.keys} />}
    </button>
  </Tooltip>
}
