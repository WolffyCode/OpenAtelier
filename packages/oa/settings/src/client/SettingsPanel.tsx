/** The settings panel: the tree of pages at the left, the path and the content of the page shown at the right. */
import { useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react'
import { useModalLayer } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import { Icon } from '@openatelier/ui-brand/client/icons'
import { followScrolling, QUIET_SCROLL_CLASS } from '@openatelier/ui-brand/client/quiet-scroll'
import type { SettingsPathStep, SettingsView } from './settings-model.ts'
import { SettingsNav, type SettingsNavActions } from './SettingsNav.tsx'
import { SETTINGS_ROW_ANCHOR } from './rows.tsx'
import css from './SettingsPanel.module.css'

/** The `data-shortcut-modal` of the panel; only commands that name it run while it is open. */
export const SETTINGS_MODAL = 'settings'

/** The page's name, for a page right under a group; the way to it, for one under another page. */
function Heading({ isUnderPage, ...way }: PathProps & { readonly isUnderPage: boolean }) {
  const page = way.path.at(-1)
  if (isUnderPage || page === undefined) return <Path {...way} />
  return <h2 className={css.title}>{page.label}</h2>
}

interface PathProps {
  readonly path: readonly SettingsPathStep[]
  readonly hostName: string
  readonly t: TranslateNS<'oaSettings'>
  readonly open: (pageId: string) => void
}

function Path({ path, hostName, t, open }: PathProps) {
  return <ol className={css.path}>
    {path.map(({ label, group, pageId }, index) => {
      const words = group === 'host' ? t('path.host', { name: hostName }) : label
      const isLast = index === path.length - 1
      const goesTo = isLast ? undefined : pageId
      return <li key={pageId ?? label} aria-current={isLast ? 'page' : undefined}>
        {index > 0 && <Icon name="lucide/chevron-right" size={13} />}
        {goesTo === undefined
          ? <span title={words}>{words}</span>
          : <button type="button" onClick={() => { open(goesTo) }}>{words}</button>}
      </li>
    })}
  </ol>
}

/** What the panel draws and sends back. */
export interface SettingsPanelProps extends Omit<SettingsNavActions, 'showHost'> {
  readonly view: SettingsView
  /** The host shown, by the name the user gave it. */
  readonly hostName: string
  /** Which host is shown, and turning to another, in the tree. */
  readonly hostSwitch: ReactNode
  readonly closeKeys: readonly string[]
  readonly t: TranslateNS<'oaSettings'>
  /** The content of the page shown. */
  readonly children?: ReactNode
  /** The line under it that does not scroll. */
  readonly foot?: ReactNode
  /** What other plugins add to the page, under its content. */
  readonly extra?: ReactNode
  /** The panel closed and has finished leaving; one function for as long as the panel is drawn. */
  readonly onGone: () => void
}

/** Draw the panel over the canvas; while it leaves it takes neither presses nor keys.
 * @param props - what the model shows, the content of the page and what the user can do.
 * @returns the panel and the shade behind it.
 */
export function SettingsPanel({ children, foot, extra, hostName, onGone, ...nav }: SettingsPanelProps) {
  const { view, t, open, close, search } = nav
  const { isOpen } = view
  const layer = useRef<HTMLDivElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  useModalLayer(panel, isOpen, close)
  useEffect(() => followScrolling(panel.current), [])
  useEffect(() => {
    if (isOpen) return
    let isStale = false
    // Without motion there is no animation to wait for, and the panel goes at once.
    const leaving = layer.current?.getAnimations({ subtree: true }).map(animation => animation.finished) ?? []
    void Promise.allSettled(leaving).then(() => { if (!isStale) onGone() })
    return () => { isStale = true }
  }, [isOpen, onGone])
  const { askedRow, pageId } = view
  useEffect(() => {
    if (askedRow === undefined) return undefined
    const row = panel.current?.querySelector<HTMLElement>(`[data-oa-settings-page] [${SETTINGS_ROW_ANCHOR}="${CSS.escape(askedRow.anchor)}"]`)
    if (row == null) return undefined
    row.scrollIntoView({ block: 'center' })
    row.dataset.found = ''
    const settle = (): void => { delete row.dataset.found }
    row.addEventListener('animationend', settle, { once: true })
    return () => {
      row.removeEventListener('animationend', settle)
      settle()
    }
  }, [askedRow, pageId])
  const onKeyDown = (event: KeyboardEvent): void => {
    const clearsSearch = event.key === 'Escape' && view.query !== '' && !event.nativeEvent.isComposing
    if (!clearsSearch) return
    event.preventDefault()
    search('')
  }
  return <div ref={layer} className={css.layer} data-leaving={isOpen ? undefined : ''} inert={!isOpen}>
    <div className={css.shade} aria-hidden="true" onClick={close} />
    <div ref={panel} tabIndex={-1} className={`${css.panel} ${QUIET_SCROLL_CLASS}`} role="dialog" aria-label={t('title')}
      aria-modal={isOpen || undefined} data-shortcut-modal={isOpen ? SETTINGS_MODAL : undefined} onKeyDown={onKeyDown}>
      <SettingsNav {...nav} />
      <section className={css.main}>
        <header className={css.head}>
          <Heading isUnderPage={view.isUnderPage} path={view.path} hostName={hostName} t={t} open={open} />
        </header>
        <div key={view.pageId} className={css.content} data-oa-settings-page={view.pageId}>
          {children}
          <div className={css.extra}>{extra}</div>
        </div>
        {foot}
      </section>
    </div>
  </div>
}
