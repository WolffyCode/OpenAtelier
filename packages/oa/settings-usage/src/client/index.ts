/**
 * Browser half of the Usage pages: what the conversations of the Host used, and under it what that costs.
 * @module
 */
import type { Context } from '@deepseek-ai/cordis'
import { RemoteStreamCarrierError } from '@deepseek-ai/dsh-api-gateway/client'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import { brandString } from '@deepseek-ai/dsh-brand'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@openatelier/canvas/client/contract'
import { CHAT_SCENES } from '@openatelier/component-chat/contract'
import type {} from '@openatelier/component-chat/client/service'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import type {} from '@openatelier/hosts/client/contract'
import { SETTINGS_PAGE_SLOT, SETTINGS_PAGES } from '@openatelier/settings/client/contract'
import remote from '@openatelier/settings-usage/remote'
import { declarePluginIcon } from '@openatelier/ui-brand/client/plugin-icons'
import type { PriceSettings, UsageReport } from '../types.ts'
import { dictionaries, USAGE_LOCALE } from './locales.ts'
import { providerNames } from './names.ts'
import type { PageInjected } from './part-props.ts'
import { PricesPage } from './PricesPage.tsx'
import { PRICES_PAGE, UsageModel } from './usage-model.ts'
import { UsagePage } from './UsagePage.tsx'

/** What the Remote and the copy need. */
export const inject = ['slots', 'remote', 'locale']
/** What the pages need besides: they are there once the canvas is, while this window may read the settings. */
const PAGE_SERVICES = ['remote.oaUsage', 'canvas', 'hosts', 'hostStatus', 'settingsPanel']

/** Take everything a stream of the Host tells. @returns stops it. */
function takeStream<Value>(
  ctx: Context, name: string, open: (signal: AbortSignal) => AsyncIterable<Value>, take: (value: Value) => void,
): () => void {
  const stream = ctx.remote.$stream<Value>({ name, open, ended: () => new RemoteStreamCarrierError(`${name} ended`) })
  const read = async (): Promise<void> => {
    for await (const delivery of stream) {
      delivery.accept()
      take(delivery.value)
    }
  }
  const failed = (error: unknown): void => { console.error(`settings-usage: ${name} is not followed any more`, error) }
  read().catch(failed)
  return () => { stream.dispose().catch(failed) }
}

function makeModel(ctx: Context): UsageModel {
  const hostId = ctx.hosts.local
  const { oaUsage } = ctx.remote
  return new UsageModel({
    remote: {
      setPrice: (...asked) => oaUsage.setPrice(hostId, ...asked), setSubscribed: (...asked) => oaUsage.setSubscribed(hostId, ...asked),
      setMoney: money => oaUsage.setMoney(hostId, money), retry: cli => oaUsage.retry(hostId, cli),
    },
    followUsage: (query, take) => takeStream<UsageReport>(ctx, 'usage', signal => oaUsage.follow(hostId, query, signal), take),
    followPrices: take => takeStream<PriceSettings>(ctx, 'prices', signal => oaUsage.followPrices(hostId, signal), take),
    link: ctx.hostStatus.local.status, isOpen: ctx.settingsPanel.isOpen, storage: window.localStorage,
    language: () => ctx.locale.getSnapshot().active,
    openPage: (pageId, row) => { ctx.settingsPanel.open(pageId, row) },
    showConversation: (id) => {
      ctx.settingsPanel.close()
      const target = { type: 'session', session: brandString<OaSessionId>(id) } as const
      ctx.canvas.open({ scene: CHAT_SCENES.conversation, target: { target } }, { userInitiated: true })
        .catch((error: unknown) => { console.error('settings-usage: the conversation does not open', error) })
    },
  })
}

function install(ctx: Context): void {
  const t = ctx.locale.bind(USAGE_LOCALE)
  const model = makeModel(ctx)
  const face = (): PageInjected => ({ model, nameProvider: providerNames(ctx.locale), hooks: { view: model.view } })
  ctx.effect(() => model.follow(), 'settings-usage: link and settings')
  ctx.effect(() => ctx.locale.subscribe(model.refresh), 'settings-usage: language')
  ctx.effect(() => ctx.settingsPanel.registerPage({ id: PRICES_PAGE, parent: SETTINGS_PAGES.usage, label: () => t('prices'), isUnlisted: true }), 'settings-usage: prices')
  ctx.effect(() => ctx.settingsPanel.describeRows(SETTINGS_PAGES.usage, () => [
    { anchor: 'prices', words: [t('prices'), ...t('words.prices').split(' ')] }, { anchor: 'tokens', words: [t('token'), ...t('words.tokens').split(' ')] },
  ]), 'settings-usage: search')
  ctx.slots.inject(SETTINGS_PAGE_SLOT, () => ctx.slots.register({
    name: SETTINGS_PAGE_SLOT, key: SETTINGS_PAGES.usage, locale: USAGE_LOCALE, inject: face,
  }, UsagePage))
  ctx.slots.inject(SETTINGS_PAGE_SLOT, () => ctx.slots.register({
    name: SETTINGS_PAGE_SLOT, key: PRICES_PAGE, locale: USAGE_LOCALE, inject: face,
  }, PricesPage))
}

/**
 * Mount the Remote and fill the pages.
 * @param ctx - the browser plugin context.
 * @returns the release of the Remote.
 */
export async function apply(ctx: Context): Promise<() => Promise<void>> {
  declarePluginIcon(ctx, '@openatelier/settings-usage', { glyph: 'lucide/chart-column', color: 'graphite' })
  const unmount = await ctx.remote.$mount(remote)
  ctx.effect(() => ctx.locale.register(USAGE_LOCALE, dictionaries), 'settings-usage: copy')
  ctx.inject(PAGE_SERVICES, install)
  return unmount
}
