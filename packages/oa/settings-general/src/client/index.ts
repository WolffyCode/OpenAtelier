/**
 * Browser half of the General page: fills the page of that name in the settings.
 * @module
 */
import type { Context } from '@deepseek-ai/cordis'
import { HarnessError } from '@deepseek-ai/dsh-error'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@openatelier/hosts/client/contract'
import remote from '@openatelier/power/remote'
import { SETTINGS_PAGE_SLOT, SETTINGS_PAGES } from '@openatelier/settings/client/contract'
import type { DesktopBackgroundBridge } from '../types.ts'
import { GeneralModel, type PowerSettings } from './general-model.ts'
import { GeneralPage } from './GeneralPage.tsx'
import { dictionaries, GENERAL_LOCALE } from './locales.ts'

/** The page follows the settings: it is there while this window may read them. */
export const inject = ['slots', 'remote', 'locale', 'configForms', 'hostStatus', 'settingsPanel']

/** The deployment's entry of `@openatelier/power`, whose configuration the page changes. */
const POWER_ENTRY = 'oa-power'
/** The Host did not answer what its computer can do. */
const OA_POWER_UNREAD = 'OA_POWER_UNREAD'

/** The desktop application's window; a browser has no bridge, and neither has an older application. */
function desktopBridge(): DesktopBackgroundBridge | undefined {
  return (window as { dshDesktop?: { background?: DesktopBackgroundBridge } }).dshDesktop?.background
}

/**
 * Fill the page.
 * @param ctx - the browser plugin context.
 * @returns the release of the remote binding.
 */
export async function apply(ctx: Context): Promise<() => Promise<void>> {
  const unmount = await ctx.remote.$mount(remote)
  ctx.effect(() => ctx.locale.register(GENERAL_LOCALE, dictionaries), 'settings-general: copy')
  ctx.inject(['remote.oaPower'], (scope) => {
    const model = new GeneralModel({
      locale: scope.locale,
      power: scope.configForms.get<PowerSettings>(POWER_ENTRY),
      readCanKeepAwake: async () => {
        const support = await scope.remote.oaPower.describe()
        if (!support.ok) throw new HarnessError('The Host did not tell what its computer can do', OA_POWER_UNREAD, { cause: support.error })
        return support.value.canKeepAwake
      },
      link: scope.hostStatus.local.status,
      desktop: desktopBridge(),
      report: (message, error) => { console.error(`settings-general: ${message}`, error) },
    })
    scope.effect(() => model.follow(), 'settings-general: follow the services')
    scope.slots.inject(SETTINGS_PAGE_SLOT, () => scope.slots.register({
      name: SETTINGS_PAGE_SLOT, key: SETTINGS_PAGES.general, locale: GENERAL_LOCALE,
      inject: () => ({ model, hooks: { view: model.view } }),
    }, GeneralPage))
  })
  return unmount
}
