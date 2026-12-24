/**
 * Browser half of the plugin market: fills the two pages of the interface plugins, tells the settings how many newer
 * versions wait, gives installed plugins their icons, and tells the Host which of them do not start here.
 * @module
 */
import type { Context } from '@deepseek-ai/cordis'
import { RemoteStreamCarrierError } from '@deepseek-ai/dsh-api-gateway/client'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-modules/client'
import { writeClipboard } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@openatelier/canvas/client/contract'
import { derived } from '@openatelier/canvas/client/observable'
import type {} from '@openatelier/file-picker/client/contract'
import type {} from '@openatelier/hosts/client/contract'
import remote from '@openatelier/plugin-market/remote'
import { SETTINGS_FOOT_SLOT, SETTINGS_PAGE_SLOT, SETTINGS_PAGES } from '@openatelier/settings/client/contract'
import { declarePluginIcon } from '@openatelier/ui-brand/client/plugin-icons'
import type { MarketFrame, MarketPlugin } from '../types.ts'
import { followFailures } from './failures.ts'
import { ListsLine } from './ListsDialog.tsx'
import { dictionaries, MARKET_LOCALE } from './locales.ts'
import { MarketModel } from './market-model.ts'
import { PluginsPage } from './PluginsPage.tsx'
import { isInTrouble } from './selection.ts'
import { iconOf } from './shown-plugin.ts'

/** The plugin's package name, under which it gives its icon. */
const PLUGIN = '@openatelier/plugin-market'
const STREAM_NAME = 'Plugin market state'
const PACKAGE_FILES = ['tgz']
/** Where the user last picked a package. */
const PICKER_KEY = 'plugin-market'

/** What the Remote and the copy need. */
export const inject = ['slots', 'remote', 'locale']
/** What the pages need besides: they are there once the canvas is, while this window may read the settings. */
const PAGE_SERVICES = ['remote.oaPluginMarket', 'modules', 'hostStatus', 'settingsPanel', 'canvas', 'pluginIcons', 'filePicker']

/** Whether the desktop application runs the page. */
function isDesktopWindow(): boolean {
  return (window as { readonly dshDesktop?: unknown }).dshDesktop !== undefined
}

/** Give the icons of installed plugins to everybody, as their manifests say them now. */
function followIcons(ctx: Context): { take(plugins: readonly MarketPlugin[]): void; readonly release: () => void } {
  const given = new Map<string, { readonly declared: string; readonly release: () => void }>()
  const drop = (id: string): void => {
    given.get(id)?.release()
    given.delete(id)
  }
  return {
    take(plugins) {
      const installed = new Map(plugins.filter(plugin => plugin.installed !== undefined).map(plugin => [plugin.id, plugin]))
      for (const id of given.keys()) if (!installed.has(id)) drop(id)
      for (const [id, { icon }] of installed) {
        const declared = JSON.stringify(icon ?? null)
        if (given.get(id)?.declared === declared) continue
        drop(id)
        // One that comes with the application gives its own.
        if (!ctx.pluginIcons.has(id)) given.set(id, { declared, release: ctx.pluginIcons.register(id, iconOf(icon)) })
      }
    },
    release: () => { for (const id of [...given.keys()]) drop(id) },
  }
}

/** Keep the number in the settings' tree: what went wrong before what is newer. */
function followMark(ctx: Context, model: MarketModel): () => void {
  const t = ctx.locale.bind(MARKET_LOCALE)
  let release: (() => void) | undefined
  let marked = ''
  const update = (): void => {
    const { plugins, jobs } = model.view.getSnapshot()
    const installed = plugins.filter(plugin => plugin.installed !== undefined)
    const troubled = installed.filter(plugin => isInTrouble(plugin, jobs.get(plugin.id))).length
    const newer = installed.filter(plugin => plugin.installed?.update !== undefined).length
    const isBad = troubled > 0
    const value = isBad ? troubled : newer
    const next = `${String(isBad)} ${String(value)}`
    if (next === marked) return
    marked = next
    release?.()
    release = value === 0 ? undefined : ctx.settingsPanel.markPage(
      SETTINGS_PAGES.uiPlugins, () => t(isBad ? 'mark.trouble' : 'mark.newer', { count: value }), { value, isBad },
    )
  }
  const stop = model.view.subscribe(update)
  update()
  return () => {
    stop()
    release?.()
  }
}

function install(ctx: Context): void {
  const t = ctx.locale.bind(MARKET_LOCALE)
  const market = ctx.remote.oaPluginMarket
  const icons = followIcons(ctx)
  const model = new MarketModel({
    remote: market,
    wording: { resolve: text => ctx.locale.resolveText(text), t, icons: ctx.pluginIcons },
    link: ctx.hostStatus.local.status,
    countCards: id => ctx.canvas.countCardsOf(id),
    pick: async (mode) => {
      const isFile = mode === 'file'
      const picked = await ctx.filePicker.pick({
        mode, title: t(isFile ? 'pick.file' : 'pick.folder'), confirmLabel: t(isFile ? 'pick.file.confirm' : 'pick.folder.confirm'), rememberKey: PICKER_KEY,
        ...isFile ? { filters: [{ label: t('pick.file.type'), extensions: PACKAGE_FILES }] } : {},
      })
      return picked?.paths[0]
    },
    copy: writeClipboard,
    openAppUpdate: () => { ctx.settingsPanel.open(SETTINGS_PAGES.about) },
    report: (message, error) => { console.error(`plugin-market: ${message}`, error) },
  })
  const failures = followFailures(ctx.modules.entries, async (id, message) => { await market.reportBroken(id, message) })
  ctx.effect(() => icons.release, 'plugin-market: icons of installed plugins')
  ctx.effect(() => failures.release, 'plugin-market: plugins that do not start')
  ctx.effect(() => {
    const stream = ctx.remote.$stream<MarketFrame>({
      name: STREAM_NAME, open: signal => market.follow(signal), ended: () => new RemoteStreamCarrierError(`${STREAM_NAME} ended`),
    })
    const read = async (): Promise<void> => {
      for await (const delivery of stream) {
        delivery.accept()
        const { plugins } = delivery.value.value
        // The icons are there before anything is drawn with them.
        if (plugins !== undefined) icons.take(plugins)
        model.take(delivery.value)
        if (plugins !== undefined) failures.expect(plugins.filter(({ installed }) => installed?.isEnabled === true).map(({ id }) => id))
      }
    }
    const reading = read().catch((error: unknown) => { console.error('plugin-market: the state is not followed any more', error) })
    return async () => {
      await stream.dispose()
      await reading
    }
  }, 'plugin-market: state')
  ctx.effect(() => model.follow(), 'plugin-market: link')
  ctx.effect(() => ctx.locale.subscribe(model.refresh), 'plugin-market: language')
  ctx.effect(() => ctx.pluginIcons.revision.subscribe(model.refresh), 'plugin-market: icons')
  ctx.effect(() => followMark(ctx, model), 'plugin-market: number in the settings')
  const language = derived([ctx.locale], () => ctx.locale.getSnapshot().active)
  for (const pageId of [SETTINGS_PAGES.uiPluginsInstalled, SETTINGS_PAGES.uiPluginsMarket]) {
    ctx.slots.inject(SETTINGS_PAGE_SLOT, () => ctx.slots.register({
      name: SETTINGS_PAGE_SLOT, key: pageId, locale: MARKET_LOCALE,
      inject: () => ({
        model, pageId, isDesktop: isDesktopWindow(), hasPage: (id: string) => ctx.settingsPanel.hasPage(id),
        openPage: (id: string) => { ctx.settingsPanel.open(id) }, hooks: { view: model.view, language },
      }),
    }, PluginsPage))
  }
  ctx.slots.inject(SETTINGS_FOOT_SLOT, () => ctx.slots.register({
    name: SETTINGS_FOOT_SLOT, key: SETTINGS_PAGES.uiPluginsMarket, locale: MARKET_LOCALE,
    inject: () => ({ model, hooks: { view: model.view } }),
  }, ListsLine))
}

/**
 * Mount the Remote and fill the pages.
 * @param ctx - the browser plugin context.
 * @returns the release of the Remote.
 */
export async function apply(ctx: Context): Promise<() => Promise<void>> {
  declarePluginIcon(ctx, PLUGIN, { glyph: 'lucide/puzzle', color: 'graphite' })
  const unmount = await ctx.remote.$mount(remote)
  ctx.effect(() => ctx.locale.register(MARKET_LOCALE, dictionaries), 'plugin-market: copy')
  ctx.inject(PAGE_SERVICES, install)
  return unmount
}
