/** The Overview page of a host: which one it is, where its data is, what helps with a fault, and restarting it. */
import { useCallback, useEffect, useState } from 'react'
import { writeClipboard } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { abbreviateHomePath } from '@deepseek-ai/dsh-util-workspace-path'
import type { HostComputer, HostLinkFailure, HostLook, HostsService, HostStatusService } from '@openatelier/hosts/client/contract'
import type {} from '@openatelier/settings/client/contract'
import {
  SettingsButton, SettingsDone, SettingsGroup, SettingsNotice, SettingsQuestion, SettingsRow,
} from '@openatelier/settings/client/parts'
import { AddHostDialog } from './AddHostDialog.tsx'
import type { RouteKind } from './add-host-form.ts'
import type { HostRow } from './host-rows.ts'
import type { HostTranslate } from './host-words.ts'
import { HostHero } from './HostHero.tsx'
import { InterruptedList } from './InterruptedList.tsx'
import { isNothing, type Interruptions } from './interruptions.ts'
import type { HostLocaleKey } from './locales.ts'
import css from './OverviewPage.module.css'

const DONE_SHOWN_MS = 4000

/** What the page acts through. */
export interface OverviewInjected {
  readonly service: Pick<HostsService, 'relabel' | 'describe' | 'diagnostics' | 'connectable'>
  readonly links: Pick<HostStatusService, 'of'>
  /** Show a folder of the window's own computer in its file manager; rejects when that did not work. */
  readonly reveal: (path: string) => Promise<void>
  /** The user has given up adding a host, or has left the page. */
  readonly stopAdding: () => void
  readonly language: () => string
  readonly hooks: {
    readonly hosts: HostObservable<readonly HostRow[]>
    readonly adding: HostObservable<boolean>
    readonly sshNames: HostObservable<readonly string[]>
    readonly interruptions: HostObservable<Interruptions>
  }
}

type PageProps = PropsRuntime<'oa.settings.page'> & PropsLocale<'oaHost'> & InjectFace<OverviewInjected>

/** What the host's computer is, read again whenever the link comes back; the last answer stays while it is down. */
function useComputer(host: HostRow, describe: HostsService['describe']): HostComputer | undefined {
  const [computer, setComputer] = useState<HostComputer>()
  const { id } = host
  const isConnected = host.status.state === 'connected'
  useEffect(() => {
    if (!isConnected) return undefined
    let isStale = false
    describe(id).then((answer) => { if (!isStale) setComputer(answer) }, (error: unknown) => {
      console.error('settings-host: the computer is not known', error)
    })
    return () => { isStale = true }
  }, [id, isConnected, describe])
  return computer
}

/** A line about what was just done, which goes by itself. */
function useDone(): readonly [HostLocaleKey | undefined, (words: HostLocaleKey) => void] {
  // A new object for each time, so that the same words said again stay as long.
  const [done, setDone] = useState<{ readonly words: HostLocaleKey }>()
  useEffect(() => {
    if (done === undefined) return undefined
    const timer = setTimeout(() => { setDone(undefined) }, DONE_SHOWN_MS)
    return () => { clearTimeout(timer) }
  }, [done])
  const say = useCallback((words: HostLocaleKey): void => { setDone({ words }) }, [])
  return [done?.words, say]
}

function FailureNotice({ reason, t }: { readonly reason: HostLinkFailure; readonly t: HostTranslate }) {
  return <SettingsNotice title={t(`reason.${reason}`)} text={t(`reason.${reason}.help`)} />
}

type HostPageProps = Pick<PageProps, 'service' | 'links' | 'reveal' | 'language' | 'useInterruptions' | 't'> & { readonly host: HostRow }

/** The page of one host, begun anew for another one. */
function HostPage({ host, service, links, reveal, language, useInterruptions, t }: HostPageProps) {
  const { id, name, way, status } = host
  const link = links.of(id)
  const interruptions = useInterruptions(names => names)
  const computer = useComputer(host, service.describe)
  const [done, say] = useDone()
  const [isAsking, setAsking] = useState(false)
  const [isRestarting, setRestarting] = useState(false)
  const isConnected = status.state === 'connected'
  const folder = computer?.dataFolder
  const relabel = useCallback((change: Partial<HostLook>): void => { service.relabel(id, change) }, [service, id])
  const restart = useCallback((): void => {
    setAsking(false)
    setRestarting(true)
    link?.restart?.()
  }, [link])
  const askToRestart = useCallback((): void => {
    if (isNothing(interruptions)) restart()
    else setAsking(true)
  }, [interruptions, restart])
  const stopAsking = useCallback((): void => { setAsking(false) }, [])
  const copy = useCallback(async (text: string, words: HostLocaleKey): Promise<void> => {
    say(await writeClipboard(text) ? words : 'copy.failed')
  }, [say])
  const copyFolder = useCallback((): void => { if (folder !== undefined) void copy(folder, 'copyPath.done') }, [folder, copy])
  const copyDiagnostics = useCallback((): void => {
    void service.diagnostics(id).then(text => copy(text, 'diagnostics.done'), (error: unknown) => {
      console.error('settings-host: no diagnostics', error)
      say('diagnostics.failed')
    })
  }, [service, id, copy, say])
  const showFolder = useCallback((): void => {
    if (folder === undefined) return
    void reveal(folder).catch((error: unknown) => {
      console.error('settings-host: the folder was not shown', error)
      say('reveal.failed')
    })
  }, [folder, reveal, say])
  return <>
    <HostHero host={host} computer={isConnected || host.isLocal ? computer : undefined} link={link} isRestarting={isRestarting}
      onChange={relabel} onRestart={restart} language={language()} t={t} />
    {status.state === 'failed' && status.reason !== undefined && <div className={css.notice}><FailureNotice reason={status.reason} t={t} /></div>}
    {(isConnected || host.isLocal) && <div className={css.rows} inert={!isConnected || isRestarting}>
      <SettingsGroup marks={{ 'data-oa-host': id }}>
        <SettingsRow name={t('data')}
          description={computer === undefined ? undefined : abbreviateHomePath(computer.dataFolder, computer.homeFolder)}>
          {way.kind === 'local'
            ? <SettingsButton disabled={folder === undefined} onClick={showFolder}>{t('reveal')}</SettingsButton>
            : <SettingsButton disabled={folder === undefined} onClick={copyFolder}>{t('copyPath')}</SettingsButton>}
        </SettingsRow>
        <SettingsRow name={t('diagnostics')} description={t('diagnostics.about')}>
          <SettingsButton onClick={copyDiagnostics}>{t('copy')}</SettingsButton>
        </SettingsRow>
        {link?.restart !== undefined && <SettingsRow name={t('restartHost')} description={t('restart.about')}>
          <SettingsButton onClick={askToRestart}>{t('restart')}</SettingsButton>
        </SettingsRow>}
      </SettingsGroup>
    </div>}
    {isAsking && <SettingsQuestion title={t('question', { name })} cancelLabel={t('cancel')} confirmLabel={t('question.confirm')}
      onCancel={stopAsking} onConfirm={restart}>
      <InterruptedList interruptions={interruptions} t={t} />
    </SettingsQuestion>}
    {done !== undefined && <SettingsDone>{t(done)}</SettingsDone>}
  </>
}

/**
 * Draw the page of the host shown.
 * @param props - the hosts, what can be done with one, and the copy.
 * @returns the page, with the box that adds a host over it while it is asked for.
 */
export function OverviewPage({ hostId, useHosts, useAdding, useSshNames, stopAdding, t, ...shared }: PageProps) {
  const host = useHosts(rows => rows.find(row => row.id === hostId))
  const ownWay = useHosts(rows => rows.find(row => row.isLocal)?.way.kind)
  const sshNames = useSshNames(names => names)
  const isAdding = useAdding(state => state)
  useEffect(() => stopAdding, [stopAdding])
  // The page in a browser has no program that could run `ssh`.
  const kinds: readonly RouteKind[] = ownWay === 'local' ? ['direct', 'ssh', 'relay'] : ['direct', 'relay']
  return <>
    {host !== undefined && <HostPage key={host.id} {...shared} host={host} t={t} />}
    {isAdding && <AddHostDialog kinds={kinds} connectable={shared.service.connectable} sshNames={sshNames} onClose={stopAdding} t={t} />}
  </>
}
