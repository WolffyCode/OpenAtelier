/** What the settings put over the canvas: the panel while it is open, and the first-run steps. */
import { useCallback, useEffect, useState } from 'react'
import type { ShortcutCatalogEntry } from '@deepseek-ai/dsh-client-shortcuts/client'
import type {
  HostObservable, InjectFace, PropsLocale, PropsRenderSlots, PropsRuntime,
} from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { HostEntry } from '@openatelier/hosts/client/contract'
import { SETTINGS_PAGES } from '../contract.ts'
import { openKeys } from './Gear.tsx'
import type { SettingsView } from './settings-model.ts'
import { SettingsPanel } from './SettingsPanel.tsx'
import type { SettingsNavActions } from './SettingsNav.tsx'

/** One first-run step, from its registration. */
export interface OnboardingStep {
  readonly id: string
  readonly order: number
}

type OverlayProps = PropsRuntime<'shell.overlay'>
  & PropsRenderSlots<'settings.onboarding' | 'oa.settings.page' | 'oa.settings.extra' | 'oa.settings.foot' | 'oa.settings.host'>
  & PropsLocale<'oaSettings'> & InjectFace<{
    actions: SettingsNavActions
    hooks: {
      view: HostObservable<SettingsView>
      hosts: HostObservable<readonly HostEntry[]>
      shortcutCatalog: HostObservable<readonly ShortcutCatalogEntry[]>
      steps: HostObservable<readonly OnboardingStep[]>
      commandTarget: HostObservable<SessionId | undefined>
    }
  }>

/** The page that takes over from each of DSH's settings sections, by which the first-run steps ask for one. */
const PAGE_OF_DSH_SECTION: Readonly<Record<string, string>> = {
  'general': SETTINGS_PAGES.general,
  'models': SETTINGS_PAGES.models,
  'agent-presets': SETTINGS_PAGES.agentPresets,
  'remote-connection': SETTINGS_PAGES.hostOverview,
}

function Panel(props: OverlayProps) {
  const { useDocumentPortal, useView, useHosts, useShortcutCatalog, renderSlot, actions, t } = props
  const Portal = useDocumentPortal()
  const view = useView(state => state)
  const hostName = useHosts(hosts => hosts.find(host => host.id === view.hostId)?.name ?? '')
  const closeKeys = useShortcutCatalog(openKeys)
  const [isDrawn, setDrawn] = useState(view.isOpen)
  const leave = useCallback(() => { setDrawn(false) }, [])
  if (view.isOpen && !isDrawn) setDrawn(true)
  if (!isDrawn) return null
  const { showHost, ...navActions } = actions
  return <Portal>
    <SettingsPanel {...navActions} view={view} hostName={hostName} hostSwitch={renderSlot('oa.settings.host', { hostId: view.hostId, showHost })}
      extra={renderSlot('oa.settings.extra', {}, { entryKey: view.pageId })}
      foot={renderSlot('oa.settings.foot', {}, { entryKey: view.pageId })} closeKeys={closeKeys} t={t} onGone={leave}>
      {renderSlot('oa.settings.page', { hostId: view.hostId, close: actions.close }, { entryKey: view.pageId })}
    </SettingsPanel>
  </Portal>
}

function Onboarding({ useSteps, useSessions, useCommandTarget, useView, renderSlot, actions }: OverlayProps) {
  const isPanelOpen = useView(state => state.isOpen)
  const target = useCommandTarget(id => id)
  const isActive = useSessions((state) => {
    const canStart = target === undefined || state.byId[target]?.blank === true
    return state.phase === 'ready' && canStart
  })
  const steps = useSteps(rows => rows)
  const [completed, setCompleted] = useState<ReadonlySet<string>>(() => new Set())
  // Onboarding waits for settings that are open already. Once begun it stays: a step can open a settings page itself.
  const [isBegun, setBegun] = useState(false)
  const isRunning = isActive && (isBegun || !isPanelOpen)
  if (isRunning !== isBegun) setBegun(isRunning)
  const step = isRunning ? steps.find(row => !completed.has(row.id)) : undefined
  useEffect(() => {
    if (!isActive) {
      setCompleted(new Set())
    }
  }, [isActive])
  if (step === undefined) return null
  return renderSlot('settings.onboarding', {
    stepId: step.id, explicit: false,
    openSection: (section) => { actions.open(PAGE_OF_DSH_SECTION[section] ?? SETTINGS_PAGES.general) },
    complete: () => { setCompleted(previous => new Set(previous).add(step.id)) },
  }, { only: step.id })
}

/** Give active first-run steps their own surfaces, and portal the panel outside the inert canvas.
 * @param props - Window hooks, the panel's state and the slots it renders.
 * @returns The current settings surfaces.
 */
export function SettingsOverlay(props: OverlayProps) {
  return <><Panel {...props} /><Onboarding {...props} /></>
}
