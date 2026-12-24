/**
 * The notifications page of the settings: the registered kinds, the ones needing the user always on and the news with
 * a switch, the kinds of the user's plugins on a card of their own; then do not disturb and the system's notifications.
 * @module
 */
import { useCallback, useEffect, type ReactNode } from 'react'
import type { HostObservable, InjectFace, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { HostLinkStatus } from '@openatelier/hosts/client/contract'
import {
  SettingsButton, SettingsFailure, SettingsGroup, SettingsNotice, SettingsRow, SettingsSelect, SettingsSwitch, SettingsValue,
} from '@openatelier/settings/client/parts'
import { DEFAULT_OUTSIDE_MODE, OUTSIDE_MODES, type OutsideMode } from '../../settings.ts'
import type { RegisteredKind } from '../model.ts'
import type { OutsideAccess, OutsideNotifier } from '../outside.ts'
import type { PreferenceChange, PreferencesView } from '../preferences.ts'
import css from './NoticesPage.module.css'
import type {} from './page-locales.ts'

type Copy = PropsLocale<'oaNoticeSettings'>

/** Plugins that come with OpenAtelier are named so; every other one is the user's. */
const SYSTEM_PLUGIN_PREFIX = '@openatelier/'

const MODE_KEYS = { off: 'outside.off', action: 'outside.action', all: 'outside.all' } as const satisfies Record<OutsideMode, string>
const PLACE_KEYS = {
  mac: { name: 'outside.mac', when: 'outside.app.when', refused: 'outside.mac.refused' },
  system: { name: 'outside.system', when: 'outside.app.when', refused: 'outside.system.refused' },
  browser: { name: 'outside.browser', when: 'outside.browser.when', refused: 'outside.browser.refused' },
} as const satisfies Record<OutsideNotifier['place'], object>

/** What the page injects: the kinds, what is set and what the user does. */
export type NoticesPageInjected = {
  readonly place: OutsideNotifier['place']
  readonly change: (change: PreferenceChange) => void
  readonly retry: () => void
  readonly forgetFailure: () => void
  readonly setDoNotDisturb: (isOn: boolean) => void
  readonly ask: () => void
  /** Only where the page can open the system's settings. */
  readonly openSystemSettings: (() => void) | undefined
  readonly hooks: {
    readonly kinds: HostObservable<readonly RegisteredKind[]>
    readonly preferences: HostObservable<PreferencesView>
    readonly doNotDisturb: HostObservable<boolean>
    readonly access: HostObservable<OutsideAccess>
    readonly link: HostObservable<HostLinkStatus>
  }
}

type PageProps = Copy & InjectFace<NoticesPageInjected>

/**
 * @param kinds - every kind registered.
 * @returns the kinds the page lists: the ones needing the user first, the application's own last among those.
 */
function listedKinds(kinds: readonly RegisteredKind[]) {
  const listed = kinds.filter(({ kind }) => kind.level !== 'quiet')
  const rankOf = ({ kind, isFromApp }: RegisteredKind) => (kind.level === 'action' ? 0 : 2) + (isFromApp ? 1 : 0)
  const ordered = listed.toSorted((left, right) => rankOf(left) - rankOf(right))
  const isSystem = ({ pluginId }: RegisteredKind) => pluginId.startsWith(SYSTEM_PLUGIN_PREFIX)
  return { system: ordered.filter(isSystem), user: ordered.filter(kind => !isSystem(kind)) }
}

function KindRow({ registered, description, preferences, change, t }: Copy & Pick<NoticesPageInjected, 'change'> & {
  readonly registered: RegisteredKind
  readonly description: string | undefined
  readonly preferences: PreferencesView
}) {
  const { kind } = registered
  const name = kind.listed?.().name ?? kind.defaultEvent()
  const turn = useCallback((isOn: boolean): void => { change({ field: 'muted', kind: kind.kind, isMuted: !isOn }) }, [change, kind.kind])
  if (kind.level === 'action') return <SettingsRow name={name} description={description}><SettingsValue>{t('kind.always')}</SettingsValue></SettingsRow>
  const isMuted = preferences.muted.includes(kind.kind)
  const restore = isMuted ? { label: t('restore', { value: t('on') }), run: () => { turn(true) } } : undefined
  return <SettingsRow name={name} description={description} restore={restore}>
    <SettingsSwitch label={name} isOn={!isMuted} onChange={turn} />
  </SettingsRow>
}

function OutsideRow({ place, mode, access, change, ask, openSystemSettings, t }: Copy & {
  readonly mode: OutsideMode
  readonly access: OutsideAccess
} & Pick<NoticesPageInjected, 'place' | 'change' | 'ask' | 'openSystemSettings'>) {
  const keys = PLACE_KEYS[place]
  const name = t(keys.name)
  const pick = useCallback((picked: OutsideMode): void => {
    change({ field: 'system', mode: picked })
    if (picked !== 'off') ask()
  }, [change, ask])
  if (access === 'insecure' || access === 'unsupported') {
    return <SettingsRow name={name} description={t(`outside.browser.${access}`)}><SettingsValue>{t('outside.cannot')}</SettingsValue></SettingsRow>
  }
  if (access === 'refused' && mode !== 'off') {
    return <SettingsRow name={name} description={t(keys.refused)}>
      {openSystemSettings === undefined
        ? <SettingsValue>{t('outside.noPermission')}</SettingsValue>
        : <SettingsButton onClick={openSystemSettings}>{t('outside.openSettings')}</SettingsButton>}
    </SettingsRow>
  }
  // Until the browser has asked, nothing is shown whichever is picked: the row offers to have it ask.
  if (access === 'undecided' && mode !== 'off') {
    return <SettingsRow name={name} description={t('outside.browser.undecided')}>
      <SettingsButton onClick={ask}>{t('outside.allow')}</SettingsButton>
    </SettingsRow>
  }
  const restore = mode === DEFAULT_OUTSIDE_MODE
    ? undefined
    : { label: t('restore', { value: t(MODE_KEYS[DEFAULT_OUTSIDE_MODE]) }), run: () => { pick(DEFAULT_OUTSIDE_MODE) } }
  return <SettingsRow name={name} description={t(keys.when)} restore={restore}>
    <SettingsSelect label={name} value={mode} options={OUTSIDE_MODES.map(value => ({ value, label: t(MODE_KEYS[value]) }))} onPick={pick} />
  </SettingsRow>
}

/**
 * Draw the page.
 * @param props - the kinds, what is set, what the user does and the copy.
 * @returns the page.
 */
export function NoticesPage({
  place, change, retry, forgetFailure, setDoNotDisturb, ask, openSystemSettings, t,
  useKinds, usePreferences, useDoNotDisturb, useAccess, useLink,
}: PageProps) {
  const { system, user } = listedKinds(useKinds(value => value))
  const preferences = usePreferences(value => value)
  const isDoNotDisturb = useDoNotDisturb(value => value)
  const access = useAccess(value => value)
  const isOffline = useLink(status => status.state !== 'connected')
  useEffect(() => forgetFailure, [forgetFailure])
  const { failed } = preferences
  const failure: ReactNode = <SettingsFailure text={t('failed')} retryLabel={t('retry')} onRetry={retry} />
  const hasFailed = (kinds: readonly RegisteredKind[]) => failed?.field === 'muted' && kinds.some(({ kind }) => kind.kind === failed.kind)
  const rowProps = { preferences, change, t }
  return <>
    {isOffline && <SettingsNotice title={t('offline')} text={t('offline.detail')} />}
    <div className={css.cards} inert={isOffline} data-oa-notices-locked={isOffline ? '' : undefined}>
      <SettingsGroup>
        {system.map(registered => <KindRow key={registered.kind.kind} registered={registered}
          description={registered.kind.listed?.().description} {...rowProps} />)}
      </SettingsGroup>
      {hasFailed(system) && failure}
      {user.length > 0 && <SettingsGroup marks={{ 'data-oa-notices-plugins': '' }}>
        {user.map(registered => <KindRow key={registered.kind.kind} registered={registered}
          description={t('plugin', { name: registered.pluginName?.() ?? registered.pluginId })} {...rowProps} />)}
      </SettingsGroup>}
      {hasFailed(user) && failure}
      <SettingsGroup>
        <SettingsRow name={t('dnd')} description={t('dnd.detail')}
          restore={isDoNotDisturb ? { label: t('restore', { value: t('off') }), run: () => { setDoNotDisturb(false) } } : undefined}>
          <SettingsSwitch label={t('dnd')} isOn={isDoNotDisturb} onChange={setDoNotDisturb} />
        </SettingsRow>
        <OutsideRow {...{ place, access, change, ask, openSystemSettings, t }} mode={preferences.system} />
      </SettingsGroup>
      {failed?.field === 'system' && failure}
    </div>
  </>
}
