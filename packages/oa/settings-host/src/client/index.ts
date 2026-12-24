/**
 * Browser half of the hosts in the settings: the switch in the row over the host pages, and the Overview page.
 * @module
 */
import type { Context } from '@deepseek-ai/cordis'
import { HarnessError } from '@deepseek-ai/dsh-error'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-client-ui-session-status/client'
import { ValueSource } from '@openatelier/canvas/client/observable'
import type {} from '@openatelier/hosts/client/contract'
import { SETTINGS_HOST_SLOT, SETTINGS_PAGE_SLOT, SETTINGS_PAGES } from '@openatelier/settings/client/contract'
import { HostRows } from './host-rows.ts'
import { HostSwitch } from './HostSwitch.tsx'
import { followInterruptions } from './interruptions.ts'
import { dictionaries, HOST_LOCALE } from './locales.ts'
import { OverviewPage } from './OverviewPage.tsx'

/** Both follow the settings: they are there while this window may read them. */
export const inject = [
  'slots', 'locale', 'sessions', 'uiSession', 'uiSession.sessionStatus', 'hosts', 'hostStatus', 'remote.desktopFiles', 'settingsPanel',
]

/** The computer did not show the folder. */
const OA_FOLDER_NOT_SHOWN = 'OA_FOLDER_NOT_SHOWN'

/**
 * Fill the page and the end of the row over it.
 * @param ctx - the browser plugin context.
 */
export function apply(ctx: Context): void {
  ctx.effect(() => ctx.locale.register(HOST_LOCALE, dictionaries), 'settings-host: copy')
  const rows = new HostRows(ctx.hosts, ctx.hostStatus)
  ctx.effect(() => rows.follow(), 'settings-host: follow the hosts')
  const adding = new ValueSource(false)
  const interruptions = followInterruptions(ctx)
  const closing = new AbortController()
  ctx.effect(() => () => { closing.abort() }, 'settings-host: showing a folder')
  ctx.slots.inject(SETTINGS_HOST_SLOT, () => ctx.slots.register({
    name: SETTINGS_HOST_SLOT, locale: HOST_LOCALE,
    inject: () => ({
      add: () => {
        ctx.settingsPanel.open(SETTINGS_PAGES.hostOverview)
        adding.set(true)
      },
      hooks: { hosts: rows.view },
    }),
  }, HostSwitch))
  ctx.slots.inject(SETTINGS_PAGE_SLOT, () => ctx.slots.register({
    name: SETTINGS_PAGE_SLOT, key: SETTINGS_PAGES.hostOverview, locale: HOST_LOCALE,
    inject: () => ({
      service: ctx.hosts, links: ctx.hostStatus,
      reveal: async (path: string) => {
        const answer = await ctx.remote.desktopFiles.open({ path, action: 'reveal' }, closing.signal)
        if (!answer.ok) throw new HarnessError('The folder was not shown', OA_FOLDER_NOT_SHOWN, { cause: answer.error })
      },
      stopAdding: () => { adding.set(false) },
      language: () => ctx.locale.getSnapshot().active,
      hooks: { hosts: rows.view, adding, sshNames: ctx.hosts.sshNames, interruptions },
    }),
  }, OverviewPage))
}
