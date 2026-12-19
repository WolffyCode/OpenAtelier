/** Panel chrome and onboarding navigation shared by registered settings sections. */
import { useEffect, useId, useRef, useState } from 'react'
import { IconCloseOutlineRegular, Tooltip, useModalLayer } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ShortcutCatalogEntry, ShortcutCommandId } from '@deepseek-ai/dsh-client-shortcuts/client'
import { BAR_ICON_BUTTON_ATTRIBUTE, towardCanvas, type BarButtonProps } from '@openatelier/shell/client/contract'
import type {
  HostObservable, InjectFace, PropsLocale, PropsRenderFactories, PropsRenderSlots, PropsRuntime,
} from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { Icon, type IconName } from '@openatelier/ui-brand/client/icons'
import { followScrolling, QUIET_SCROLL_CLASS } from '@openatelier/ui-brand/client/quiet-scroll'
import css from './SettingsOverlay.module.css'

/** The command that opens the panel; the gear's tooltip shows its effective keys. */
export const SETTINGS_OPEN_COMMAND = 'settings.open' as ShortcutCommandId
/** What an absent or unbound command shows: no keys. Shared so the selector result stays stable. */
const NO_KEYS: readonly string[] = []

/** Selected section is retained when the panel closes. */
export interface PanelState {
  readonly open: boolean
  readonly section: string
}

/** Navigation metadata projected from a registration. */
export interface Row {
  id: string
  label: string
  order: number
}

type OverlayProps = PropsRuntime<'shell.overlay'> & PropsRenderFactories & PropsRenderSlots<'settings.onboarding'>
  & PropsLocale<'settings'> & InjectFace<{
    open: (section?: string) => void
    close: () => void
    hooks: {
      panel: HostObservable<PanelState>
      sections: HostObservable<readonly Row[]>
      steps: HostObservable<readonly Row[]>
      commandTarget: HostObservable<SessionId | undefined>
    }
  }>

/** What the gear injects: the open action and the shortcut catalog its tooltip reads the keys from. */
export type GearInjected = {
  readonly open: () => void
  readonly hooks: { readonly shortcutCatalog: HostObservable<readonly ShortcutCatalogEntry[]> }
}

/** The gear's icon, on its bar and where the shell lists it (its 「⋯」 menu, 「栏里放什么…」). */
export const GEAR_ICON: IconName = 'general/settings'

/** Render the settings button on its bar (S11 1.1).
 * @param props - The bar's edge, the settings action, the shortcut catalog and localized labels.
 * @returns Settings button with its name and keys in a tooltip.
 */
export function Gear({ edge, open, useShortcutCatalog, t }: BarButtonProps & PropsLocale<'settings'> & InjectFace<GearInjected>) {
  const keys = useShortcutCatalog(entries => entries.find(entry => entry.id === SETTINGS_OPEN_COMMAND)?.keys ?? NO_KEYS)
  return <Tooltip label={t('title')} shortcutKeys={keys} side={towardCanvas(edge)}>
    <button type="button" {...{ [BAR_ICON_BUTTON_ATTRIBUTE]: '' }} aria-label={t('title')} onClick={() => { open() }}><Icon name={GEAR_ICON} /></button>
  </Tooltip>
}

type DialogProps = Pick<OverlayProps, 'renderFactorySlot' | 't' | 'open' | 'close' | 'useSections'>

function SettingsDialog({ renderFactorySlot, t, open, close, useSections, section }: DialogProps & { section: string }) {
  const panel = useRef<HTMLDivElement>(null)
  const titleId = useId()
  const rows = useSections(items => items)
  const selected = rows.find(row => row.id === section) ?? rows[0]
  useModalLayer(panel, true, close)
  // The panel's nav and content scroll with the thin scrollbar of OpenAtelier (quiet-scroll).
  useEffect(() => followScrolling(panel.current), [])
  return <div className={css.backdrop}>
    <div className={css.mask} aria-hidden="true" onClick={close} />
    <div ref={panel} tabIndex={-1} className={`${css.panel} ${QUIET_SCROLL_CLASS}`} role="dialog" aria-modal="true"
      aria-labelledby={titleId} data-shortcut-modal="settings">
      <h2 id={titleId}>{t('title')}</h2>
      <button className={css.close} type="button" aria-label={t('close')} onClick={close}>
        <IconCloseOutlineRegular size={18} />
      </button>
      <nav aria-labelledby={titleId}>
        {rows.map(row => <button key={row.id} type="button" aria-current={selected?.id === row.id ? 'page' : undefined}
          onClick={() => { open(row.id) }}>{row.label}</button>)}
      </nav>
      <div className={css.content}>
        {selected && renderFactorySlot('settings.section.view', { id: selected.id, close })}
      </div>
    </div>
  </div>
}

/** Give active onboarding steps their own surfaces, and portal the panel outside the inert canvas.
 * @param props - Window hooks and section renderers from the slot registry.
 * @returns The current settings surfaces.
 */
export function SettingsOverlay(props: OverlayProps) {
  const { useDocumentPortal, usePanel, useSteps, useSessions, useCommandTarget, renderSlot, open, close } = props
  const Portal = useDocumentPortal()
  const panel = usePanel(state => state)
  const target = useCommandTarget(id => id)
  const isActive = useSessions((state) => {
    const canStart = target === undefined || state.byId[target]?.blank === true
    return state.phase === 'ready' && canStart
  })
  const steps = useSteps(rows => rows)
  const [completed, setCompleted] = useState<ReadonlySet<string>>(() => new Set())
  const step = isActive ? steps.find(row => !completed.has(row.id)) : undefined
  const lastStep = useRef(step?.id)
  useEffect(() => {
    if (!isActive) {
      setCompleted(new Set())
    }
  }, [isActive])
  useEffect(() => {
    // A new onboarding surface owns focus. It can subsequently open a settings editor itself.
    const hasAppeared = lastStep.current === undefined && step?.id !== undefined
    if (hasAppeared && panel.open) {
      close()
    }
    lastStep.current = step?.id
  }, [step?.id, close, panel.open])
  return <>
    {panel.open && <Portal><SettingsDialog {...props} section={panel.section} /></Portal>}
    {step && renderSlot('settings.onboarding', {
      stepId: step.id, explicit: false, openSection: open,
      complete: () => { setCompleted(previous => new Set(previous).add(step.id)) },
    }, { only: step.id })}
  </>
}
