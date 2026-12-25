/**
 * Browser half of the Models & CLI pages: one page for all CLIs, one for each, and one for each of their model providers.
 * @module
 */
import type { ReactNode } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type { LocalizedText } from '@deepseek-ai/dsh-package-manifest'
import { RemoteStreamCarrierError } from '@deepseek-ai/dsh-api-gateway/client'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {} from '@openatelier/chat-agent-sessions/client/service'
import type {} from '@openatelier/component-terminal/client/contract'
import type {} from '@openatelier/hosts/client/contract'
import { cliSettingsPage, SETTINGS_FOOT_SLOT, SETTINGS_PAGE_SLOT, SETTINGS_PAGES } from '@openatelier/settings/client/contract'
import remote from '@openatelier/settings-models/remote'
import { declarePluginIcon } from '@openatelier/ui-brand/client/plugin-icons'
import type { CliSettings, ModelsSettings } from '../types.ts'
import { AddPage } from './AddPage.tsx'
import { CliPage } from './CliPage.tsx'
import { HomePage, type PageInjected, type PageProps } from './HomePage.tsx'
import { dictionaries, MODELS_LOCALE } from './locales.ts'
import { ADD_CLI, ModelsModel, NEW_PROVIDER, placePage, providerPage } from './models-model.ts'
import { PlaceFoot, PlacePage } from './PlacePage.tsx'
import { ProviderFoot, ProviderPage } from './ProviderPage.tsx'
import { RemovedLock, type RemovedLockInjected } from './RemovedLock.tsx'
import { nameOf } from './standing.tsx'

/** What the Remote and the copy need. */
export const inject = ['slots', 'remote', 'locale']
/** What the pages need besides: they are there once the canvas is, while this window may read the settings. */
const PAGE_SERVICES = ['remote.oaModels', 'agentSessions', 'hosts', 'hostStatus', 'settingsPanel']

/** A page under the one of all CLIs. */
interface UnderPage {
  readonly id: string
  readonly parent: string
  /** What the user calls it, by which a renamed page is told apart. */
  readonly name: string
  readonly label: () => string
  readonly Page: (props: PageProps) => ReactNode
  readonly Foot?: typeof ProviderFoot
}

/** Every page there is for what is configured now. */
function pagesOf(clis: readonly CliSettings[], t: Parameters<typeof nameOf>[1]): UnderPage[] {
  return clis.flatMap((cli): UnderPage[] => {
    const parent = cliSettingsPage(cli.id)
    const provider = (providerId: string | undefined, name: string, label: () => string): UnderPage => ({
      id: providerPage(cli.id, providerId ?? NEW_PROVIDER), parent, name, label, Foot: ProviderFoot,
      Page: props => ProviderPage({ ...props, cliId: cli.id, providerId }),
    })
    return [
      {
        id: parent, parent: SETTINGS_PAGES.models, name: cli.name, label: () => cli.name,
        Page: props => CliPage({ ...props, cliId: cli.id }),
      },
      provider(undefined, '', () => t('provider.add')), ...cli.providers.map(entry => provider(entry.id, entry.name, () => nameOf(entry, t))),
      ...cli.place === undefined ? [] : [{
        id: placePage(cli.id), parent, name: cli.name, label: () => t('place'), Foot: PlaceFoot, Page: (props: PageProps) => PlacePage({ ...props, cliId: cli.id }),
      }],
    ]
  })
}

/** Keep the pages under the one of all CLIs as the settings are: a page stays the same while its CLI, provider and name do. */
function followPages(ctx: Context, model: ModelsModel, face: () => PageInjected): () => void {
  const t = ctx.locale.bind(MODELS_LOCALE)
  const listed = new Map<string, { readonly name: string; readonly release: () => void }>()
  const update = (): void => {
    const { clis } = model.view.getSnapshot()
    if (clis === undefined) return
    const pages = pagesOf(clis.map(({ settings }) => settings), t)
    for (const [id, { release }] of listed) {
      if (pages.some(page => page.id === id)) continue
      release()
      listed.delete(id)
    }
    for (const { id, parent, name, label, Page, Foot } of pages) {
      const known = listed.get(id)
      if (known?.name === name) continue
      known?.release()
      const stops = [
        ctx.settingsPanel.registerPage({ id, parent, label, isUnlisted: true }),
        ctx.slots.inject(SETTINGS_PAGE_SLOT, () => ctx.slots.register({
          name: SETTINGS_PAGE_SLOT, key: id, locale: MODELS_LOCALE, inject: face,
        }, Page)),
        ...Foot === undefined ? [] : [ctx.slots.inject(SETTINGS_FOOT_SLOT, () => ctx.slots.register({
          name: SETTINGS_FOOT_SLOT, key: id, locale: MODELS_LOCALE, inject: face,
        }, Foot))],
      ]
      listed.set(id, { name, release: () => { stops.forEach((stop) => { stop() }) } })
    }
  }
  const stop = model.view.subscribe(update)
  update()
  return () => {
    stop()
    listed.forEach(({ release }) => { release() })
  }
}

function install(ctx: Context): void {
  const t = ctx.locale.bind(MODELS_LOCALE)
  const hostId = ctx.hosts.local
  const { oaModels } = ctx.remote
  const model = new ModelsModel({
    remote: {
      save: (...given) => oaModels.save(hostId, ...given), removeProvider: (...given) => oaModels.removeProvider(hostId, ...given),
      order: (...given) => oaModels.order(hostId, ...given), turn: (...given) => oaModels.turn(hostId, ...given),
      setDefault: (...given) => oaModels.setDefault(hostId, ...given), turnCli: (...given) => oaModels.turnCli(hostId, ...given),
      removalOf: (...given) => oaModels.removalOf(hostId, ...given), removeCli: (...given) => oaModels.removeCli(hostId, ...given),
      savePlace: (...given) => oaModels.savePlace(hostId, ...given),
      checkAddress: (...given) => oaModels.checkAddress(hostId, ...given), listModels: (...given) => oaModels.listModels(hostId, ...given),
    },
    agents: ctx.agentSessions.agents, link: ctx.hostStatus.local.status, refresh: () => ctx.agentSessions.refresh(),
    openPage: (pageId) => { ctx.settingsPanel.open(pageId) }, hold: ask => ctx.settingsPanel.hold(ask), copyName: name => t('copy.name', { name }),
  })
  const signIn = (line: string): void => {
    ctx.settingsPanel.close()
    ctx.get('terminal')?.open({ prefill: line }).catch((error: unknown) => { console.error('settings-models: no terminal to sign in at', error) })
  }
  const face = () => ({ model, signIn, hooks: { view: model.view } })
  ctx.effect(() => {
    const stream = ctx.remote.$stream<ModelsSettings>({
      name: 'Settings of the CLIs', open: signal => oaModels.follow(hostId, signal), ended: () => new RemoteStreamCarrierError('Settings of the CLIs ended'),
    })
    const read = async (): Promise<void> => {
      for await (const delivery of stream) {
        delivery.accept()
        model.take(delivery.value)
      }
    }
    const reading = read().catch((error: unknown) => { console.error('settings-models: the settings of the CLIs are not followed any more', error) })
    return async () => {
      await stream.dispose()
      await reading
    }
  }, 'settings-models: settings of the CLIs')
  ctx.effect(() => model.follow(), 'settings-models: link and agents')
  ctx.effect(() => ctx.locale.subscribe(model.refresh), 'settings-models: language')
  ctx.effect(() => followPages(ctx, model, face), 'settings-models: pages')
  ctx.effect(() => ctx.settingsPanel.registerPage({ id: ADD_CLI, parent: SETTINGS_PAGES.models, label: () => t('add'), isUnlisted: true }), 'settings-models: adding a CLI')
  const textOf = (text: LocalizedText): string => ctx.locale.resolveText(text)
  ctx.slots.inject(SETTINGS_PAGE_SLOT, () => ctx.slots.register({
    name: SETTINGS_PAGE_SLOT, key: ADD_CLI, locale: MODELS_LOCALE, inject: face,
  }, (props: PageProps) => AddPage({ ...props, textOf })))
  ctx.slots.inject(SETTINGS_PAGE_SLOT, () => ctx.slots.register({
    name: SETTINGS_PAGE_SLOT, key: SETTINGS_PAGES.models, locale: MODELS_LOCALE, inject: face,
  }, HomePage))
  ctx.inject(['conversation'], (scope) => { lockRemoved(scope, model) })
}

/** A conversation whose CLI is gone can only be read. */
function lockRemoved(ctx: Context, model: ModelsModel): void {
  const { blocks } = ctx.conversation
  ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
    name: 'conversation.input.dock', id: 'models-removed-lock', order: 4, locale: MODELS_LOCALE,
    inject: (sessionId: SessionId): RemovedLockInjected => ({
      sessionId, hooks: { view: model.view, entries: ctx.agentSessions.sessions },
      block: (reason) => {
        const block = { reason }
        blocks.set(sessionId, block)
        return () => { if (blocks.storeFor(sessionId).getSnapshot() === block) blocks.set(sessionId, undefined) }
      },
    }),
  }, RemovedLock))
}

/**
 * Mount the Remote and fill the pages.
 * @param ctx - the browser plugin context.
 * @returns the release of the Remote.
 */
export async function apply(ctx: Context): Promise<() => Promise<void>> {
  declarePluginIcon(ctx, '@openatelier/settings-models', { glyph: 'lucide/cpu', color: 'graphite' })
  const unmount = await ctx.remote.$mount(remote)
  ctx.effect(() => ctx.locale.register(MODELS_LOCALE, dictionaries), 'settings-models: copy')
  ctx.inject(PAGE_SERVICES, install)
  return unmount
}
