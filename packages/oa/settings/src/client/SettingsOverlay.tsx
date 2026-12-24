/** What the settings put over the canvas: the panel while it is open, and the first-run steps. */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { ShortcutCatalogEntry } from '@deepseek-ai/dsh-client-shortcuts/client'
import type {
  HostObservable, InjectFace, PropsLocale, PropsRenderSlots, PropsRuntime,
} from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { HostEntry, HostLinkState, HostLinkStatus } from '@openatelier/hosts/client/contract'
import { SETTINGS_PAGES } from '../contract.ts'
import { openKeys } from './Gear.tsx'
import type { SettingsLocaleKey } from './locales.ts'
import type { SettingsView } from './settings-model.ts'
import { SettingsPanel } from './SettingsPanel.tsx'
import type { SettingsNavActions } from './SettingsNav.tsx'

/** One first-run step, from its registration. */
export interface OnboardingStep {
  readonly id: string
  readonly order: number
}

type OverlayProps = PropsRuntime<'shell.overlay'> & PropsRenderSlots<'settings.onboarding' | 'oa.settings.page' | 'oa.settings.foot'>
  & PropsLocale<'oaSettings'> & InjectFace<{
    actions: SettingsNavActions
    hooks: {
      view: HostObservable<SettingsView>
      hosts: HostObservable<readonly HostEntry[]>
      link: HostObservable<HostLinkStatus>
      shortcutCatalog: HostObservable<readonly ShortcutCatalogEntry[]>
      steps: HostObservable<readonly OnboardingStep[]>
      commandTarget: HostObservable<SessionId | undefined>
    }
  }>

const LINK_WORDS: Readonly<Record<HostLinkState, SettingsLocaleKey>> = {
  connected: 'host.connected', starting: 'host.connecting', reconnecting: 'host.connecting', failed: 'host.failed',
}

/** The page that takes over from each of DSH's settings sections, by which the first-run steps ask for one. */
const PAGE_OF_DSH_SECTION: Readonly<Record<string, string>> = {
  'general': SETTINGS_PAGES.general,
  'models': SETTINGS_PAGES.models,
  'agent-presets': SETTINGS_PAGES.models,
  'remote-connection': SETTINGS_PAGES.hostOverview,
}

function Panel(props: OverlayProps) {
  const { useDocumentPortal, useView, useHosts, useLink, useShortcutCatalog, renderSlot, actions, t } = props
  const Portal = useDocumentPortal()
  const view = useView(state => state)
  const name = useHosts(hosts => hosts.find(host => host.id === view.hostId)?.name ?? '')
  const link = useLink(status => status.state)
  const closeKeys = useShortcutCatalog(openKeys)
  const [isDrawn, setDrawn] = useState(view.isOpen)
  const leave = useCallback(() => { setDrawn(false) }, [])
  if (view.isOpen && !isDrawn) setDrawn(true)
  if (!isDrawn) return null
  return <Portal>
    <SettingsPanel {...actions} view={view} host={{ name, link, status: t(LINK_WORDS[link]) }} closeKeys={closeKeys} t={t}
      onGone={leave} foot={renderSlot('oa.settings.foot', {}, { entryKey: view.pageId })}>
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
  const step = isActive ? steps.find(row => !completed.has(row.id)) : undefined
  const lastStep = useRef(step?.id)
  useEffect(() => {
    if (!isActive) {
      setCompleted(new Set())
    }
  }, [isActive])
  useEffect(() => {
    // A new onboarding surface owns focus. It can subsequently open a settings page itself.
    const hasAppeared = lastStep.current === undefined && step?.id !== undefined
    if (hasAppeared && isPanelOpen) {
      actions.close()
    }
    lastStep.current = step?.id
  }, [step?.id, actions, isPanelOpen])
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
