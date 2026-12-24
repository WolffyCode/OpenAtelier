/** Canvas registration of the conversation directory tab (对话树 v2): the kind, its tab body and its tab menu items. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-shortcuts/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import { initialTreeState, type Action, type TreeState } from '@openatelier/chat-tree-model'
import type {} from '@openatelier/file-picker/client/contract'
import { CHAT_SCENES } from '@openatelier/component-chat/contract'
import type { CanvasComponentType, CanvasTabMenuItem, ComponentRef } from '@openatelier/canvas/client/contract'
import { declarePluginIcon } from '@openatelier/ui-brand/client/plugin-icons'
import { createTreeRegistry, treeStateSchema, type TreeRegistry } from './adapter/index.ts'
import { treeLinks } from './adapter/links.ts'
import { ChatTreeTab, type ChatTreeInjected } from './view/ChatTreeTab.tsx'
import { dictionaries } from './view/locales.ts'
import { treeMenuOf } from './view/tree-menu.ts'

const kind = 'openatelier.chat-tree'
const implementation = '@openatelier/component-chat-tree#tree'
const locale = 'oaChatTree'

declare module '@openatelier/canvas/client/contract' {
  interface CanvasComponentStateMap {
    [kind]: TreeState
  }
}

/** The plugin's package name, under which it gives its icon. */
const PLUGIN = '@openatelier/component-chat-tree'
/** The plugin whose cards show the conversations the tree opens. */
const CHAT_PLUGIN = '@openatelier/component-chat'

/** Services required to offer the tree in the grid. */
export const inject = [
  'agentSessions', 'chatComponent',
  'canvas', 'slots', 'locale', 'shortcuts', 'uiWorkspace', 'sessions', 'workspaces', 'uiSession', 'uiSession.sessionStatus',
  'hosts', 'hostStatus', 'contextMenus', 'remoteAccess', 'search',
]

const TAB_ICONS: Partial<Record<Action, NonNullable<CanvasTabMenuItem['icon']>>> = {
  new: 'lucide/square-pen', search: 'general/search', addProject: 'general/add',
  expandAll: 'general/expandAll', collapseAll: 'general/collapseAll', showArchive: 'oi/general/archive',
}

/**
 * The tab's own items at the top of 「页签特有」 (对话规格 3.9): the tree's menu for the tab, in its words.
 * @param ctx - browser plugin scope for the menu labels.
 * @param registry - the trees of the tabs.
 * @returns the kind's `tabMenu`.
 */
function tabMenuOf(ctx: Context, registry: TreeRegistry): (ref: ComponentRef<typeof kind>) => readonly CanvasTabMenuItem[] {
  const t = ctx.locale.bind(locale)
  return (ref) => {
    const model = registry.treeFor(ref.id)
    const look = { t, projects: model.getSnapshot().projects }
    const { entries, commands } = treeMenuOf(model.menu('tab'), 'tab', look)
    return entries.flatMap((entry, index): readonly CanvasTabMenuItem[] => {
      if (entry.kind !== 'item') return []
      const command = commands.get(entry.id)
      const icon = command?.type === 'invoke' ? TAB_ICONS[command.action] : undefined
      const isAfterLine = entries[index - 1]?.kind === 'separator'
      return [{
        id: entry.id,
        label: entry.label,
        ...(icon ? { icon } : {}),
        separatorBefore: isAfterLine,
        enabled: () => entry.isDisabled === true ? '' : true,
        run: () => { if (command !== undefined) void model.dispatch(command) },
      }]
    })
  }
}

/**
 * Offer the conversation directory as a tab.
 * @param ctx - browser plugin scope.
 */
export function apply(ctx: Context): void {
  declarePluginIcon(ctx, PLUGIN, { glyph: 'g-list', color: 'sky' })
  ctx.effect(() => ctx.locale.register(locale, dictionaries), 'component-chat-tree: locale')
  const t = ctx.locale.bind(locale)
  const registry = createTreeRegistry(ctx)
  ctx.effect(() => () => { registry.dispose() }, 'component-chat-tree: trees')
  const type: CanvasComponentType<typeof kind> = {
    kind, implementation, label: () => t('kind'), plugin: PLUGIN,
    defaultSize: { w: 480, h: 360 }, minSize: { w: 260, h: 180 },
    host: 'client', multiple: true, state: treeStateSchema, start: initialTreeState,
    title: () => ({ getSnapshot: () => t('tab'), subscribe: listener => ctx.locale.subscribe(listener) }),
    tabMenu: tabMenuOf(ctx, registry),
    // A tree keeps one conversation card of its own out of the box: made by the first open, then opened into.
    opens: [{
      scene: CHAT_SCENES.conversation, label: () => t('link.conversation'), look: { plugin: CHAT_PLUGIN }, rule: 'pin',
      listing: { pickHint: () => t('link.pickHint') },
    }],
  }
  ctx.effect(() => ctx.canvas.registerType(type), 'component-chat-tree: kind')
  const legacySlot = 'sidebar.workspaces.session.menu.item'
  const injected: ChatTreeInjected = {
    registry, linksOf: id => treeLinks(ctx, id), shortcutCatalog: ctx.shortcuts.catalog,
    legacyItems: {
      getSnapshot: () => ctx.slots.entries(legacySlot).length > 0,
      subscribe: listener => ctx.slots.subscribe(legacySlot, listener),
    },
    pickFolder: async (options) => {
      const picked = await ctx.get('filePicker')?.pick({ ...options, mode: 'directory', rememberKey: 'project' })
      return picked?.paths[0]
    },
  }
  ctx.effect(() => ctx.slots.inject('canvas.component.body', () => ctx.slots.register({
    name: 'canvas.component.body', key: implementation, locale,
    children: { 'sidebar.session.row.trailing': { kind: 'list', scope: 'root', inline: true } },
    inject: () => injected,
  }, ChatTreeTab)), 'component-chat-tree: body')
}
