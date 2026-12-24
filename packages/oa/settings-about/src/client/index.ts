/**
 * Browser half of the about page: fills the page of that name in the settings and the page under it with the works this
 * product contains, and marks the settings while a newer version waits.
 * @module
 */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-modules/client'
import type { DesktopUpdateControls } from '@deepseek-ai/dsh-client-ui-settings-general/types'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-client-ui-session-status/client'
import { SETTINGS_PAGE_SLOT, SETTINGS_PAGES } from '@openatelier/settings/client/contract'
import { AboutPage } from './AboutPage.tsx'
import { channelOf } from './channel.ts'
import { followInterruptions } from '@openatelier/settings-host/client/restart'
import { ABOUT_LOCALE, dictionaries } from './locales.ts'
import { PRODUCT } from './product.ts'
import { UpdateModel } from './update-model.ts'
import { WorksPage } from './WorksPage.tsx'

/** The pages follow the settings: they are there while this window may read them. */
export const inject = ['slots', 'locale', 'modules', 'sessions', 'uiSession', 'uiSession.sessionStatus', 'settingsPanel']

const PRODUCT_NAME = 'OpenAtelier'
const WORKS_PAGE = 'about.works'
/** The states in which the user has something to do about a newer version. */
const WAITING_STATES: readonly string[] = ['available', 'ready']

/** The desktop's updater, which its preload puts on the window; browsers have none. */
function desktopUpdater(): DesktopUpdateControls | undefined {
  return (globalThis as typeof globalThis & { dshDesktop?: { updates?: DesktopUpdateControls } }).dshDesktop?.updates
}

/**
 * Fill the pages and keep the mark.
 * @param ctx - the browser plugin context.
 */
export function apply(ctx: Context): void {
  ctx.effect(() => ctx.locale.register(ABOUT_LOCALE, dictionaries), 'settings-about: copy')
  const t = ctx.locale.bind(ABOUT_LOCALE)
  const interruptions = followInterruptions(ctx)
  const model = new UpdateModel({ bridge: desktopUpdater(), mismatch: ctx.modules.entries.releaseMismatch, interruptions })
  ctx.effect(() => model.follow(), 'settings-about: follow the updater')
  ctx.effect(() => {
    let release: (() => void) | undefined
    const update = (): void => {
      const isWaiting = WAITING_STATES.includes(model.view.getSnapshot().state.kind)
      if (isWaiting) release ??= ctx.settingsPanel.markPage(SETTINGS_PAGES.about, () => t('mark'))
      else {
        release?.()
        release = undefined
      }
    }
    const stop = model.view.subscribe(update)
    update()
    return () => {
      stop()
      release?.()
    }
  }, 'settings-about: mark')
  ctx.effect(() => ctx.settingsPanel.registerPage({
    id: WORKS_PAGE, parent: SETTINGS_PAGES.about, isUnlisted: true, label: () => t('works'),
  }), 'settings-about: works page')
  ctx.slots.inject(SETTINGS_PAGE_SLOT, () => ctx.slots.register({
    name: SETTINGS_PAGE_SLOT, key: SETTINGS_PAGES.about, locale: ABOUT_LOCALE,
    inject: () => ({
      model, channel: channelOf(process.env.DSH_CLIENT_TITLE, PRODUCT_NAME),
      version: process.env.DSH_CLIENT_PRODUCT_VERSION ?? PRODUCT.version,
      openWorks: () => { ctx.settingsPanel.open(WORKS_PAGE) }, hooks: { view: model.view, interruptions },
    }),
  }, AboutPage))
  ctx.slots.inject(SETTINGS_PAGE_SLOT, () => ctx.slots.register({
    name: SETTINGS_PAGE_SLOT, key: WORKS_PAGE, locale: ABOUT_LOCALE,
  }, WorksPage))
}
