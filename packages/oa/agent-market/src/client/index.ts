/**
 * Browser half of the agent market: fills the page of the settings where skills, MCP servers and plugins for agents are
 * found and added, and tells the settings how many newer versions wait.
 * @module
 */
import type { Context } from '@deepseek-ai/cordis'
import { RemoteStreamCarrierError } from '@deepseek-ai/dsh-api-gateway/client'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import { writeClipboard } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { ExtensionState } from '@openatelier/agent-contracts/extensions'
import type {} from '@openatelier/agent-directory/remote'
import remote from '@openatelier/agent-market/remote'
import { derived } from '@openatelier/canvas/client/observable'
import type {} from '@openatelier/chat-agent-sessions/client/service'
import type {} from '@openatelier/file-picker/client/contract'
import type {} from '@openatelier/hosts/client/contract'
import { SETTINGS_PAGE_SLOT, SETTINGS_PAGES } from '@openatelier/settings/client/contract'
import { declarePluginIcon } from '@openatelier/ui-brand/client/plugin-icons'
import type { AgentMarketFrame } from '../types.ts'
import { ADD_ANCHOR, AgentMarketPage, SOURCES_ANCHOR } from './AgentMarketPage.tsx'
import { AGENT_MARKET_SERVICE, type AgentMarketFace } from './contract.ts'
import { AGENT_MARKET_LOCALE, dictionaries } from './locales.ts'
import { AgentMarketModel } from './market-model.ts'
import { jobOf, urgencyOf } from './things.ts'

/** The plugin's package name, under which it gives its icon. */
const PLUGIN = '@openatelier/agent-market'
/** Where the user last picked a directory. */
const PICKER_KEY = 'agent-market'

/** What the Remote and the copy need. */
export const inject = ['slots', 'remote', 'locale']
/** What the page needs besides: they are there once the canvas is, while this window may read the settings. */
const PAGE_SERVICES = [
  'remote.oaAgentMarket', 'remote.oaAgentExtensions', 'agentSessions', 'hosts', 'hostStatus', 'settingsPanel', 'filePicker',
]

/** Keep the number in the settings' tree: what went wrong before what is newer. */
function followMark(ctx: Context, model: AgentMarketModel): () => void {
  const t = ctx.locale.bind(AGENT_MARKET_LOCALE)
  let release: (() => void) | undefined
  let marked = ''
  const update = (): void => {
    const { added, jobs } = model.view.getSnapshot()
    const troubled = added.filter((thing) => {
      const job = jobOf(thing, jobs)
      return (thing.added?.missing.length ?? 0) === 0 && urgencyOf(thing, job) === 0 && (job === undefined || job.phase === 'failed')
    }).length
    const newer = added.filter(({ added: known }) => known?.news?.version !== undefined).length
    const isBad = troubled > 0
    const value = isBad ? troubled : newer
    const next = `${String(isBad)} ${String(value)}`
    if (next === marked) return
    marked = next
    release?.()
    release = value === 0 ? undefined : ctx.settingsPanel.markPage(
      SETTINGS_PAGES.agentMarket, () => t(isBad ? 'mark.trouble' : 'mark.newer', { count: value }), { value, isBad },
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
  const t = ctx.locale.bind(AGENT_MARKET_LOCALE)
  const hostId = ctx.hosts.local
  const market = ctx.remote.oaAgentMarket
  const library = ctx.remote.oaAgentExtensions
  const model = new AgentMarketModel({
    market: {
      check: isAsked => market.check(hostId, isAsked),
      items: id => market.items(hostId, id), servers: (...asked) => market.servers(hostId, ...asked),
      picture: (sourceId, id) => market.picture(hostId, sourceId, id), add: (sourceId, id) => market.add(hostId, sourceId, id),
      update: (id, agreed) => market.update(hostId, id, agreed),
      retry: id => market.retry(hostId, id), cancel: id => market.cancel(hostId, id),
      saveSource: (input, signal) => market.saveSource(hostId, input, signal), removeSource: id => market.removeSource(hostId, id),
      restoreSource: id => market.restoreSource(hostId, id), turnSource: (id, isOn) => market.turnSource(hostId, id, isOn),
      orderSources: ids => market.orderSources(hostId, ids),
    },
    library: {
      inspectPlugin: path => library.inspectPlugin(hostId, path), addPlugin: (...given) => library.addPlugin(hostId, ...given),
      removePlugin: id => library.removePlugin(hostId, id), inspectSkill: path => library.inspectSkill(hostId, path),
      addSkill: (...given) => library.addSkill(hostId, ...given), removeSkill: id => library.removeSkill(hostId, id),
      saveMcpServer: input => library.saveMcpServer(hostId, input), fillMcpServer: (...given) => library.fillMcpServer(hostId, ...given),
      removeMcpServer: id => library.removeMcpServer(hostId, id),
    },
    agents: ctx.agentSessions.agents, link: ctx.hostStatus.local.status, t, resolve: text => ctx.locale.resolveText(text),
    pickDirectory: async (kind) => {
      const picked = await ctx.filePicker.pick({
        mode: 'directory', title: t(kind === 'skill' ? 'pick.skill' : 'pick.plugin'), confirmLabel: t('pick.confirm'), rememberKey: PICKER_KEY,
      })
      return picked?.paths[0]
    },
    goToAdded: () => { ctx.settingsPanel.open(SETTINGS_PAGES.agentMarketInstalled) },
    copy: writeClipboard,
    report: (message, error) => { console.error(`agent-market: ${message}`, error) },
  })
  const follow = <Value>(name: string, open: (signal: AbortSignal) => AsyncIterable<Value>, take: (value: Value) => void): void => {
    ctx.effect(() => {
      const stream = ctx.remote.$stream<Value>({ name, open, ended: () => new RemoteStreamCarrierError(`${name} ended`) })
      const read = async (): Promise<void> => {
        for await (const delivery of stream) {
          delivery.accept()
          take(delivery.value)
        }
      }
      const reading = read().catch((error: unknown) => { console.error(`agent-market: ${name} is not followed any more`, error) })
      return async () => {
        await stream.dispose()
        await reading
      }
    }, `agent-market: ${name}`)
  }
  follow<AgentMarketFrame>('Agent market state', signal => market.follow(hostId, signal), (frame) => { model.take(frame) })
  follow<ExtensionState>('What is kept for agents', signal => library.follow(hostId, signal), (state) => { model.takeAdded(state) })
  ctx.effect(() => model.follow(), 'agent-market: link and agents')
  ctx.effect(() => ctx.locale.subscribe(model.refresh), 'agent-market: language')
  ctx.effect(() => followMark(ctx, model), 'agent-market: number in the settings')
  ctx.effect(() => ctx.settingsPanel.describeRows(SETTINGS_PAGES.agentMarket, () => [
    { anchor: ADD_ANCHOR, words: [t('server.new'), 'mcp', 'skills', t('add.skill'), t('add.plugin')] },
    { anchor: SOURCES_ANCHOR, words: [t('sources'), t('sources.manage'), 'marketplace', 'registry'] },
  ]), 'agent-market: words of the search')
  const language = derived([ctx.locale], () => ctx.locale.getSnapshot().active)
  for (const pageId of [SETTINGS_PAGES.agentMarket, SETTINGS_PAGES.agentMarketInstalled]) {
    // What a tab was narrowed to stays as the user looks at the other one.
    const narrowed = { current: { sourceId: 'all', kind: 'all' } }
    ctx.slots.inject(SETTINGS_PAGE_SLOT, () => ctx.slots.register({
      name: SETTINGS_PAGE_SLOT, key: pageId, locale: AGENT_MARKET_LOCALE,
      inject: () => ({
        model, isAdded: pageId === SETTINGS_PAGES.agentMarketInstalled, openPage: (id: string) => { ctx.settingsPanel.open(id) }, narrowed,
        hooks: { view: model.view, language },
      }),
    }, AgentMarketPage))
  }
  const face: AgentMarketFace = {
    added: derived([model.view], () => {
      const { isLoading, added } = model.view.getSnapshot()
      return isLoading ? undefined : added
    }),
    pictureOf: model.picture,
    show: (key) => {
      ctx.settingsPanel.open(SETTINGS_PAGES.agentMarketInstalled)
      model.open(key)
    },
  }
  ctx.effect(() => ctx.reflect.provide(AGENT_MARKET_SERVICE, face), 'agent-market: ctx.agentMarket')
}

/**
 * Mount the Remote and fill the page.
 * @param ctx - the browser plugin context.
 * @returns the release of the Remote.
 */
export async function apply(ctx: Context): Promise<() => Promise<void>> {
  declarePluginIcon(ctx, PLUGIN, { glyph: 'lucide/bot', color: 'graphite' })
  const unmount = await ctx.remote.$mount(remote)
  ctx.effect(() => ctx.locale.register(AGENT_MARKET_LOCALE, dictionaries), 'agent-market: copy')
  ctx.inject(PAGE_SERVICES, install)
  return unmount
}
