/**
 * Browser half of the agent roles in the settings: one page for all of them and one for each.
 * @module
 */
import type { ReactNode } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import { RemoteStreamCarrierError } from '@deepseek-ai/dsh-api-gateway/client'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { RoleId, RoleState } from '@openatelier/agent-contracts/roles'
import type {} from '@openatelier/agent-directory/remote'
import type {} from '@openatelier/agent-market/client/contract'
import type {} from '@openatelier/chat-agent-sessions/client/service'
import type {} from '@openatelier/hosts/client/contract'
import { SETTINGS_FOOT_SLOT, SETTINGS_PAGE_SLOT, SETTINGS_PAGES } from '@openatelier/settings/client/contract'
import { declarePluginIcon } from '@openatelier/ui-brand/client/plugin-icons'
import { HomePage } from './HomePage.tsx'
import { dictionaries, ROLES_LOCALE } from './locales.ts'
import type { PageInjected, PageProps } from './part-props.ts'
import { RoleFoot, RolePage } from './RolePage.tsx'
import { rolePage, RolesModel } from './roles-model.ts'

/** What the copy and the roles need. */
export const inject = ['slots', 'remote', 'locale']
/** What the pages need besides: they are there once the canvas is, while this window may read the settings. */
const PAGE_SERVICES = ['remote.oaAgentRoles', 'agentMarket', 'agentSessions', 'hosts', 'hostStatus', 'settingsPanel']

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

/** Keep a page for each role there is; one stays the same while its role has its name. */
function followPages(ctx: Context, model: RolesModel, face: () => PageInjected): () => void {
  const listed = new Map<RoleId, { readonly name: string; readonly release: () => void }>()
  const update = (): void => {
    const { roles } = model.view.getSnapshot()
    if (roles === undefined) return
    for (const [id, { release }] of listed) {
      if (roles.some(role => role.id === id)) continue
      release()
      listed.delete(id)
    }
    for (const { id, name } of roles) {
      const known = listed.get(id)
      if (known?.name === name) continue
      known?.release()
      listed.set(id, { name, release: listPage(ctx, id, () => name, face) })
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
  const t = ctx.locale.bind(ROLES_LOCALE)
  const hostId = ctx.hosts.local
  const { oaAgentRoles } = ctx.remote
  const model = new RolesModel({
    remote: {
      saveRole: input => oaAgentRoles.saveRole(hostId, input), removeRole: id => oaAgentRoles.removeRole(hostId, id),
      setDefaultRole: id => oaAgentRoles.setDefaultRole(hostId, id),
    },
    market: ctx.agentMarket, agents: ctx.agentSessions.agents, link: ctx.hostStatus.local.status,
    openPage: (pageId) => { ctx.settingsPanel.open(pageId) }, hold: ask => ctx.settingsPanel.hold(ask),
    resolve: text => ctx.locale.resolveText(text), t,
  })
  const face = (): PageInjected => ({ model, pictureOf: ctx.agentMarket.pictureOf, hooks: { view: model.view } })
  ctx.effect(() => {
    const stream = ctx.remote.$stream<RoleState>({
      name: 'Agent roles', open: signal => oaAgentRoles.follow(hostId, signal), ended: () => new RemoteStreamCarrierError('Agent roles ended'),
    })
    const read = async (): Promise<void> => {
      for await (const delivery of stream) {
        delivery.accept()
        model.take(delivery.value)
      }
    }
    const reading = read().catch((error: unknown) => { console.error('settings-roles: the roles are not followed any more', error) })
    return async () => {
      await stream.dispose()
      await reading
    }
  }, 'settings-roles: roles')
  ctx.effect(() => model.follow(), 'settings-roles: link and agents')
  ctx.effect(() => ctx.locale.subscribe(model.refresh), 'settings-roles: language')
  ctx.effect(() => listPage(ctx, undefined, () => t('page.new'), face), 'settings-roles: page of a new role')
  ctx.effect(() => followPages(ctx, model, face), 'settings-roles: pages')
  ctx.slots.inject(SETTINGS_PAGE_SLOT, () => ctx.slots.register({
    name: SETTINGS_PAGE_SLOT, key: SETTINGS_PAGES.agentRoles, locale: ROLES_LOCALE, inject: face,
  }, HomePage))
}

/**
 * Fill the pages.
 * @param ctx - the browser plugin context.
 */
export function apply(ctx: Context): void {
  declarePluginIcon(ctx, '@openatelier/settings-roles', { glyph: 'lucide/user', color: 'graphite' })
  ctx.effect(() => ctx.locale.register(ROLES_LOCALE, dictionaries), 'settings-roles: copy')
  ctx.inject(PAGE_SERVICES, install)
}
