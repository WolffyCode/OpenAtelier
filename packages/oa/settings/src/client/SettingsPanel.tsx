/** The settings panel: the tree of pages at the left, the path and the content of the page shown at the right. */
import { useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react'
import { useModalLayer } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import { Icon } from '@openatelier/ui-brand/client/icons'
import { followScrolling, QUIET_SCROLL_CLASS } from '@openatelier/ui-brand/client/quiet-scroll'
import type { SettingsScope } from '../contract.ts'
import { HostDot, type ShownHost } from './HostDot.tsx'
import type { SettingsLocaleKey } from './locales.ts'
import type { SettingsPathStep, SettingsView } from './settings-model.ts'
import { SettingsNav, type SettingsNavActions } from './SettingsNav.tsx'
import css from './SettingsPanel.module.css'

/** The `data-shortcut-modal` of the panel; only commands that name it run while it is open. */
export const SETTINGS_MODAL = 'settings'

const SCOPE_WORDS: Readonly<Record<SettingsScope, { readonly name: SettingsLocaleKey; readonly hint: SettingsLocaleKey }>> = {
  device: { name: 'scope.device', hint: 'scope.device.hint' },
  everywhere: { name: 'scope.everywhere', hint: 'scope.everywhere.hint' },
  host: { name: 'scope.host', hint: 'scope.host.hint' },
}

function ScopeIcon({ scope, host }: { scope: SettingsScope; host: ShownHost }) {
  if (scope === 'host') return <HostDot host={host} />
  return <Icon name={scope === 'device' ? 'lucide/laptop' : 'lucide/puzzle'} size={13} />
}

interface PathProps {
  readonly path: readonly SettingsPathStep[]
  readonly host: ShownHost
  readonly t: TranslateNS<'oaSettings'>
  readonly open: (pageId: string) => void
}

function Path({ path, host, t, open }: PathProps) {
  return <ol className={css.path}>
    {path.map(({ label, group, pageId }, index) => {
      const words = group === 'host' ? t('path.host', { name: host.name }) : label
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
export interface SettingsPanelProps extends SettingsNavActions {
  readonly view: SettingsView
  readonly host: ShownHost
  readonly closeKeys: readonly string[]
  readonly t: TranslateNS<'oaSettings'>
  /** The content of the page shown. */
  readonly children?: ReactNode
  /** The panel closed and has finished leaving; one function for as long as the panel is drawn. */
  readonly onGone: () => void
}

/** Draw the panel over the canvas; while it leaves it takes neither presses nor keys.
 * @param props - what the model shows, the content of the page and what the user can do.
 * @returns the panel and the shade behind it.
 */
export function SettingsPanel({ children, onGone, ...nav }: SettingsPanelProps) {
  const { view, host, t, open, close, search } = nav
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
  const onKeyDown = (event: KeyboardEvent): void => {
    const clearsSearch = event.key === 'Escape' && view.query !== '' && !event.nativeEvent.isComposing
    if (!clearsSearch) return
    event.preventDefault()
    search('')
  }
  const scope = SCOPE_WORDS[view.scope]
  return <div ref={layer} className={css.layer} data-leaving={isOpen ? undefined : ''} inert={!isOpen}>
    <div className={css.shade} aria-hidden="true" onClick={close} />
    <div ref={panel} tabIndex={-1} className={`${css.panel} ${QUIET_SCROLL_CLASS}`} role="dialog" aria-label={t('title')}
      aria-modal={isOpen || undefined} data-shortcut-modal={isOpen ? SETTINGS_MODAL : undefined} onKeyDown={onKeyDown}>
      <SettingsNav {...nav} />
      <section className={css.main}>
        <header className={css.head}>
          <Path path={view.path} host={host} t={t} open={open} />
          <span className={css.scope} title={t(scope.hint)}><ScopeIcon scope={view.scope} host={host} />{t(scope.name)}</span>
        </header>
        <div className={css.content} data-oa-settings-page={view.pageId}>{children}</div>
      </section>
    </div>
  </div>
}
