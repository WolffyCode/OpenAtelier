/**
 * Browser half of the agent roles and presets in the settings: a page for all roles and one for each, and a page of which
 * role goes to whom, with one for each directory.
 * @module
 */
import type { ReactNode } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import { RemoteStreamCarrierError } from '@deepseek-ai/dsh-api-gateway/client'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type { RoleId, RoleState } from '@openatelier/agent-contracts/roles'
import type {} from '@openatelier/agent-directory/remote'
import type {} from '@openatelier/agent-market/client/contract'
import { derived } from '@openatelier/canvas/client/observable'
import type {} from '@openatelier/chat-agent-sessions/client/service'
import type {} from '@openatelier/file-picker/client/contract'
import type {} from '@openatelier/hosts/client/contract'
import { SETTINGS_FOOT_SLOT, SETTINGS_PAGE_SLOT, SETTINGS_PAGES } from '@openatelier/settings/client/contract'
import { providerNameIn } from '@openatelier/settings-models/client/looks'
import type {} from '@openatelier/settings-models/remote'
import type { ModelsSettings } from '@openatelier/settings-models/types'
import remote from '@openatelier/settings-roles/remote'
import { declarePluginIcon } from '@openatelier/ui-brand/client/plugin-icons'
import type { PresetState } from '../types.ts'
import { DirectoryPage } from './DirectoryPage.tsx'
import { HomePage } from './HomePage.tsx'
import { dictionaries, ROLES_LOCALE } from './locales.ts'
import type { PageInjected, PageProps, PresetsInjected, PresetsPageProps } from './part-props.ts'
import { directoryPage, PresetsModel } from './presets-model.ts'
import { PresetsPage } from './PresetsPage.tsx'
import { RoleFoot, RolePage } from './RolePage.tsx'
import { rolePage, RolesModel } from './roles-model.ts'
import { followWorkModes } from './work-modes.ts'

/** What the copy and the roles need. */
export const inject = ['slots', 'remote', 'locale']
/** What the pages need besides: they are there once the canvas is, while this window may read the settings. */
const PAGE_SERVICES = [
  'remote.oaAgentRoles', 'remote.oaRolePresets', 'remote.oaModels', 'remote.agentPresets', 'remote.settings', 'configForms',
  'agentMarket', 'agentSessions', 'filePicker', 'hosts', 'hostStatus', 'sessions', 'settingsPanel', 'uiSession',
]
/** Where the user last picked a directory. */
const PICKER_KEY = 'agent-presets'

/** List a page of a role. @returns takes it away again. */
function listPage(ctx: Context, roleId: RoleId | undefined, label: () => string, face: () => PageInjected): () => void {
  const id = rolePage(roleId)
  const Page = (props: PageProps): ReactNode => RolePage({ ...props, roleId })
  const stops = [
    ctx.settingsPanel.registerPage({ id, parent: SETTINGS_PAGES.agentRoles, label, isUnlisted: true }),
    ctx.slots.inject(SETTINGS_PAGE_SLOT, () => ctx.slots.register({
      name: SETTINGS_PAGE_SLOT, key: id, locale: ROLES_LOCALE, inject: face,
    }, Page)),
    ctx.slots.inject(SETTINGS_FOOT_SLOT, () => ctx.slots.register({
      name: SETTINGS_FOOT_SLOT, key: id, locale: ROLES_LOCALE, inject: face,
    }, RoleFoot)),
  ]
  return () => { stops.forEach((stop) => { stop() }) }
}

/** One of many things with a page of its own. */
interface PageEntry { readonly id: string; readonly name: string }

/** Keep a page for each entry there is; one stays the same while its entry has its name. */
function followPages(
  source: HostObservable<unknown>, read: () => readonly PageEntry[] | undefined, list: (entry: PageEntry) => () => void,
): () => void {
  const listed = new Map<string, { readonly name: string; readonly release: () => void }>()
  const update = (): void => {
    const entries = read()
    if (entries === undefined) return
    for (const [id, { release }] of listed) {
      if (entries.some(entry => entry.id === id)) continue
      release()
      listed.delete(id)
    }
    for (const entry of entries) {
      const known = listed.get(entry.id)
      if (known?.name === entry.name) continue
      known?.release()
      listed.set(entry.id, { name: entry.name, release: list(entry) })
    }
  }
  const stop = source.subscribe(update)
  update()
  return () => {
    stop()
    listed.forEach(({ release }) => { release() })
  }
}

/** List the page of a directory. @returns takes it away again. */
function listDirectory(ctx: Context, { id: path, name }: PageEntry, face: () => PresetsInjected): () => void {
  const id = directoryPage(path)
  const Page = (props: PresetsPageProps): ReactNode => DirectoryPage({ ...props, path })
  const stops = [
    ctx.settingsPanel.registerPage({ id, parent: SETTINGS_PAGES.agentPresets, label: () => name, isUnlisted: true }),
    ctx.slots.inject(SETTINGS_PAGE_SLOT, () => ctx.slots.register({
      name: SETTINGS_PAGE_SLOT, key: id, locale: ROLES_LOCALE, inject: face,
    }, Page)),
  ]
  return () => { stops.forEach((stop) => { stop() }) }
}

/** Take everything a stream of the Host tells, for as long as the plugin is there. */
function followStream<Value>(
  ctx: Context, name: string, open: (signal: AbortSignal) => AsyncIterable<Value>, take: (value: Value) => void,
): void {
  ctx.effect(() => {
    const stream = ctx.remote.$stream<Value>({ name, open, ended: () => new RemoteStreamCarrierError(`${name} ended`) })
    const read = async (): Promise<void> => {
      for await (const delivery of stream) {
        delivery.accept()
        take(delivery.value)
      }
    }
    const reading = read().catch((error: unknown) => { console.error(`settings-roles: ${name} is not followed any more`, error) })
    return async () => {
      await stream.dispose()
      await reading
    }
  }, `settings-roles: ${name}`)
}

function makePresets(ctx: Context, roles: RolesModel): PresetsModel {
  const hostId = ctx.hosts.local
  const { oaAgentRoles, oaRolePresets } = ctx.remote
  const { commandTarget } = ctx.uiSession.surfaces
  const { sessions } = ctx.agentSessions
  const t = ctx.locale.bind(ROLES_LOCALE)
  return new PresetsModel({
    remote: {
      assignRole: (...asked) => oaAgentRoles.assignRole(hostId, ...asked), followAgain: path => oaAgentRoles.followAgain(hostId, path),
      addDirectory: path => oaAgentRoles.addDirectory(hostId, path), leaveOut: (...asked) => oaAgentRoles.leaveOut(hostId, ...asked),
      agree: (...asked) => oaAgentRoles.agree(hostId, ...asked), look: () => oaRolePresets.look(hostId),
    },
    roles, modes: followWorkModes(ctx), t, nameOf: provider => providerNameIn(ctx.locale, provider),
    currentDirectory: derived([commandTarget, sessions, ctx.sessions.list], () => {
      const id = commandTarget.getSnapshot()
      return id === undefined ? undefined : sessions.getSnapshot().get(id)?.cwd ?? ctx.sessions.list.getSnapshot().byId[id]?.cwd
    }),
    openPage: (pageId) => { ctx.settingsPanel.open(pageId) },
    pickDirectory: async () => {
      const picked = await ctx.filePicker.pick({
        mode: 'directory', title: t('directory.pick'), confirmLabel: t('directory.pick.confirm'), rememberKey: PICKER_KEY,
      })
      return picked?.paths[0]
    },
  })
}

function install(ctx: Context): void {
  const t = ctx.locale.bind(ROLES_LOCALE)
  const hostId = ctx.hosts.local
  const { oaAgentRoles, oaRolePresets, oaModels } = ctx.remote
  const model = new RolesModel({
    remote: {
      saveRole: input => oaAgentRoles.saveRole(hostId, input), removeRole: id => oaAgentRoles.removeRole(hostId, id),
      setDefaultRole: id => oaAgentRoles.setDefaultRole(hostId, id),
    },
    market: ctx.agentMarket, agents: ctx.agentSessions.agents, link: ctx.hostStatus.local.status,
    openPage: (pageId) => { ctx.settingsPanel.open(pageId) }, hold: ask => ctx.settingsPanel.hold(ask),
    resolve: text => ctx.locale.resolveText(text), t,
  })
  const presets = makePresets(ctx, model)
  const places = derived([presets.view], () => presets.view.getSnapshot().places)
  const face = (): PageInjected => ({ model, pictureOf: ctx.agentMarket.pictureOf, hooks: { view: model.view, places } })
  const presetsFace = (): PresetsInjected => ({ model: presets, hooks: { view: presets.view } })
  followStream<RoleState>(ctx, 'agent roles', signal => oaAgentRoles.follow(hostId, signal), (state) => { model.take(state) })
  followStream<PresetState>(ctx, 'agent presets', signal => oaRolePresets.follow(hostId, signal), (state) => { presets.take(state) })
  followStream<ModelsSettings>(ctx, 'CLIs', signal => oaModels.follow(hostId, signal), (models) => { presets.takeModels(models) })
  ctx.effect(() => model.follow(), 'settings-roles: link and agents')
  ctx.effect(() => presets.follow(), 'settings-roles: roles of the presets')
  ctx.effect(() => ctx.locale.subscribe(() => {
    model.refresh()
    presets.refresh()
  }), 'settings-roles: language')
  ctx.effect(() => listPage(ctx, undefined, () => t('page.new'), face), 'settings-roles: page of a new role')
  ctx.effect(() => followPages(
    model.view, () => model.view.getSnapshot().roles, ({ id, name }) => listPage(ctx, id as RoleId, () => name, face),
  ), 'settings-roles: pages of roles')
  ctx.effect(() => followPages(
    presets.view, () => presets.view.getSnapshot().directories.map(({ path, name }) => ({ id: path, name })),
    entry => listDirectory(ctx, entry, presetsFace),
  ), 'settings-roles: pages of directories')
  ctx.slots.inject(SETTINGS_PAGE_SLOT, () => ctx.slots.register({
    name: SETTINGS_PAGE_SLOT, key: SETTINGS_PAGES.agentRoles, locale: ROLES_LOCALE, inject: face,
  }, HomePage))
  ctx.slots.inject(SETTINGS_PAGE_SLOT, () => ctx.slots.register({
    name: SETTINGS_PAGE_SLOT, key: SETTINGS_PAGES.agentPresets, locale: ROLES_LOCALE, inject: presetsFace,
  }, PresetsPage))
}

/**
 * Mount the Remote and fill the pages.
 * @param ctx - the browser plugin context.
 * @returns the release of the Remote.
 */
export async function apply(ctx: Context): Promise<() => Promise<void>> {
  declarePluginIcon(ctx, '@openatelier/settings-roles', { glyph: 'lucide/user', color: 'graphite' })
  const unmount = await ctx.remote.$mount(remote)
  ctx.effect(() => ctx.locale.register(ROLES_LOCALE, dictionaries), 'settings-roles: copy')
  ctx.inject(PAGE_SERVICES, install)
  return unmount
}
