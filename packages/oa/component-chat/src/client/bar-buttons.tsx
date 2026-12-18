/**
 * The conversation buttons on the bars (S11 1.1, 三): Sessions, new Session, search. Each opens its tooltip toward the
 * canvas from whichever bar it is on.
 * @module
 */
import { ShortcutKeys, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, HostObservable, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import { BAR_ICON_BUTTON_ATTRIBUTE, towardCanvas, type BarButtonProps } from '@openatelier/shell/client/contract'
import type { SessionsPanelState } from './sessions-panel.tsx'
import { SEARCH_OPENER_ATTRIBUTE, SEARCH_TOGGLE_ICON } from '@openatelier/search/client/contract'
import { Icon, type IconName } from '@openatelier/ui-brand/client/icons'
import css from './BarButtons.module.css'

type Copy = PropsLocale<'oaChat'>

/** The icons of the three buttons, on the bars and where the shell lists them (its 「⋯」 menu, 「栏里放什么…」). */
export const BAR_BUTTON_ICONS = {
  sessions: 'oi/toolwindows/agents', newSession: 'session-new', search: SEARCH_TOGGLE_ICON,
} as const satisfies Record<string, IconName>

/** Effective keycaps of a shortcut command; empty when the command is not bound. */
export type CommandKeys = HostObservable<readonly string[]>

/** What the Sessions button injects: the panel it toggles and whether any Session is running. */
export type SessionsButtonInjected = {
  readonly togglePanel: (anchor: HTMLElement) => void
  readonly hooks: { readonly anyRunning: HostObservable<boolean>; readonly sessionsPanel: HostObservable<SessionsPanelState> }
}

/**
 * The Sessions button: the agents icon, circled by a turning arc while a Session runs, never a count (S11 1.1); a
 * click opens or closes the panel, and it looks pressed while the panel shows.
 * @param props - the bar's edge, panel toggle, running and panel state hooks, copy.
 * @returns the button.
 */
export function SessionsButton(
  { edge, t, togglePanel, useAnyRunning, useSessionsPanel }: BarButtonProps & Copy & InjectFace<SessionsButtonInjected>,
) {
  const isRunning = useAnyRunning(value => value)
  const isOpen = useSessionsPanel(state => state.open)
  return <Tooltip label={t('sessions')} side={towardCanvas(edge)} disabled={isOpen}>
    <button type="button" className={css.sessions} {...{ [BAR_ICON_BUTTON_ATTRIBUTE]: '' }} aria-label={t('sessions')}
      aria-pressed={isOpen}
      data-oa-running={isRunning || undefined} data-oa-sessions-button=''
      onClick={(event) => { togglePanel(event.currentTarget) }}>
      <Icon name={BAR_BUTTON_ICONS.sessions} />
    </button>
  </Tooltip>
}

/** What the new Session button injects: the start action and the effective keys of the new Session command. */
export type NewSessionInjected = { readonly start: () => void; readonly hooks: { readonly newSessionKeys: CommandKeys } }

/**
 * The new Session button.
 * @param props - the bar's edge, start action, keys hook and copy.
 * @returns the button.
 */
export function NewSessionButton({ edge, t, start, useNewSessionKeys }: BarButtonProps & Copy & InjectFace<NewSessionInjected>) {
  const keys = useNewSessionKeys(value => value)
  return <Tooltip label={t('newSession')} shortcutKeys={keys} side={towardCanvas(edge)}>
    <button type="button" {...{ [BAR_ICON_BUTTON_ATTRIBUTE]: '' }} aria-label={t('newSession')} onClick={start}><Icon name={BAR_BUTTON_ICONS.newSession} /></button>
  </Tooltip>
}

/** What the search button injects: the panel's toggle, whether it is open and the effective keys of ⇧⌘F. */
export type SearchButtonInjected = {
  readonly toggle: () => void
  readonly hooks: { readonly searchKeys: CommandKeys; readonly searchOpen: HostObservable<boolean> }
}

/**
 * The search button (E4, S12 一.1): it opens and closes the search panel and looks pressed while the panel is open. In
 * the top bar's centre it is drawn like a text field (S11 1.2): magnifier, the faint word and its keycaps, as wide as
 * the shell gives it; on any other part of a bar it is a plain icon button, its tip carrying the keys.
 * @param props - the bar's edge and part, the toggle, keys and open hooks and copy.
 * @returns the search button.
 */
export function SearchButton(
  { edge, segment, t, toggle, useSearchKeys, useSearchOpen }: BarButtonProps & Copy & InjectFace<SearchButtonInjected>,
) {
  const keys = useSearchKeys(value => value)
  const isOpen = useSearchOpen(value => value)
  if (segment !== 'centre') {
    return <Tooltip label={t('searchHint')} shortcutKeys={keys} side={towardCanvas(edge)}>
      <button type="button" {...{ [BAR_ICON_BUTTON_ATTRIBUTE]: '' }} aria-label={t('search')} aria-pressed={isOpen}
        {...{ [SEARCH_OPENER_ATTRIBUTE]: '' }} onClick={toggle}>
        <Icon name={BAR_BUTTON_ICONS.search} />
      </button>
    </Tooltip>
  }
  return <Tooltip label={t('searchHint')} side={towardCanvas(edge)}>
    <button
      type="button"
      className={css.search}
      aria-label={t('search')}
      aria-pressed={isOpen}
      {...{ [SEARCH_OPENER_ATTRIBUTE]: '' }}
      onClick={toggle}
    >
      <Icon name={BAR_BUTTON_ICONS.search} size={14} />
      <span className={css.placeholder}>{t('search')}</span>
      {keys.length > 0 && <ShortcutKeys keys={keys} className={css.keys} />}
    </button>
  </Tooltip>
}
