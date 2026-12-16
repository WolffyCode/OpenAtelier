/**
 * The conversation items on the floating island (spec 3-01): Sessions with the unread count, new Session, search.
 * @module
 */
import { ShortcutKeys, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, HostObservable, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionsPanelState } from './sessions-panel.tsx'
import { SEARCH_OPENER_ATTRIBUTE } from '@openatelier/search/client/contract'
import { Icon } from '@openatelier/ui-brand/client/icons'
import css from './Island.module.css'

type Copy = PropsLocale<'oaChat'>

/** Effective keycaps of a shortcut command; empty when the command is not bound. */
export type IslandKeys = HostObservable<readonly string[]>

/** Wait before an island tooltip shows, so sweeping across the island stays quiet. */
const TOOLTIP_DELAY_MS = 500
/** Above this the badge shows a plus sign instead of the exact number (演示页 .count stays one or two digits). */
const MAX_SHOWN_UNREAD = 99

/** What the Sessions item injects: the panel it toggles and the unread count. */
export type IslandSessionsInjected = {
  readonly togglePanel: (anchor: HTMLElement) => void
  readonly hooks: { readonly unreadCount: HostObservable<number>; readonly sessionsPanel: HostObservable<SessionsPanelState> }
}

/**
 * The Sessions item: the agents icon with the unread count in its corner; a click opens or closes the panel.
 * @param props - panel toggle, unread count and panel state hooks, copy.
 * @returns the item.
 */
export function IslandSessions({ t, togglePanel, useUnreadCount, useSessionsPanel }: Copy & InjectFace<IslandSessionsInjected>) {
  const unread = useUnreadCount(count => count)
  const isOpen = useSessionsPanel(state => state.open)
  const hasUnread = unread > 0
  const shownUnread = unread > MAX_SHOWN_UNREAD ? `${String(MAX_SHOWN_UNREAD)}+` : String(unread)
  const label = hasUnread ? t('sessionsUnread', { count: unread }) : t('sessions')
  return <Tooltip label={label} side="bottom" delayMs={TOOLTIP_DELAY_MS} disabled={isOpen}>
    <button type="button" className={css.iconButton} aria-label={label} aria-pressed={isOpen} data-oa-island-sessions=''
      onClick={(event) => { togglePanel(event.currentTarget) }}>
      <Icon name='oi/toolwindows/agents' />
      {hasUnread && <span className={css.count} aria-hidden='true'>{shownUnread}</span>}
    </button>
  </Tooltip>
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
    <button type="button" className={css.iconButton} aria-label={t('newSession')} onClick={start}><Icon name='session-new' /></button>
  </Tooltip>
}

/** What the search item injects: the panel's toggle, whether it is open and the effective keys of ⇧⌘F. */
export type IslandSearchInjected = {
  readonly toggle: () => void
  readonly hooks: { readonly searchKeys: IslandKeys; readonly searchOpen: HostObservable<boolean> }
}

/**
 * The search item: magnifier, the word and its keycaps; it opens and closes the search panel (E4, S12 一.1) and looks
 * pressed while the panel is open.
 * @param props - the toggle, keys and open hooks and copy.
 * @returns the search button.
 */
export function IslandSearch({ t, toggle, useSearchKeys, useSearchOpen }: Copy & InjectFace<IslandSearchInjected>) {
  const keys = useSearchKeys(value => value)
  const isOpen = useSearchOpen(value => value)
  return <Tooltip label={t('searchHint')} side="bottom" delayMs={TOOLTIP_DELAY_MS}>
    <button
      type="button"
      className={css.search}
      aria-pressed={isOpen}
      {...{ [SEARCH_OPENER_ATTRIBUTE]: '' }}
      onClick={toggle}
    >
      <Icon name='general/search' size={14} />
      <span>{t('search')}</span>
      {keys.length > 0 && <ShortcutKeys keys={keys} className={css.keys} />}
    </button>
  </Tooltip>
}
