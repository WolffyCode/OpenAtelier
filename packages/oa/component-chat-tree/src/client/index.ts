/** Canvas registration for the existing workspace browser. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { SidebarSectionInjected } from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type { CanvasComponentType } from '@openatelier/canvas/client/contract'
import { initialTreeState, type TreeState } from '@openatelier/chat-tree-model'
import { treeStateSchema } from './adapter/index.ts'
import { ConversationTree } from './ConversationTree.tsx'

const kind = 'openatelier.chat-tree'
const implementation = '@openatelier/component-chat-tree#tree'
const locale = 'oaChatTree'
const sectionInject: SidebarSectionInjected = {
  hooks: { sectionScroller: (_standard, context) => context.useSectionScroller },
}
const dictionaries = {
  zh: { kind: 'agent对话树', tab: '对话树目录' },
  en: { kind: 'Agent conversation tree', tab: 'Conversation directory' },
  ja: { kind: 'エージェントの会話ツリー', tab: '会話一覧' },
  de: { kind: 'Agenten-Unterhaltungsbaum', tab: 'Unterhaltungsverzeichnis' },
  es: { kind: 'Árbol de conversaciones del agente', tab: 'Directorio de conversaciones' },
  fr: { kind: 'Arborescence des conversations de l’agent', tab: 'Répertoire des conversations' },
  pt: { kind: 'Árvore de conversas do agente', tab: 'Diretório de conversas' },
  ru: { kind: 'Дерево диалогов агента', tab: 'Каталог диалогов' },
}

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    oaChatTree: keyof typeof dictionaries.zh
  }
}

declare module '@openatelier/canvas/client/contract' {
  interface CanvasComponentStateMap {
    [kind]: TreeState
  }
}

/** Services required to offer the tree in the grid. */
export const inject = ['canvas', 'slots', 'locale', 'uiWorkspace']

/**
 * Offer the workspace browser as a tab. Its view preferences belong to ui-workspace.
 * @param ctx - browser plugin scope.
 */
export function apply(ctx: Context): void {
  ctx.effect(() => ctx.locale.register(locale, dictionaries), 'component-chat-tree: locale')
  const t = ctx.locale.bind(locale)
  const type: CanvasComponentType = {
    kind, implementation, label: () => t('kind'), glyph: 'g-list', color: 'sky',
    defaultSize: { w: 480, h: 360 }, minSize: { w: 260, h: 180 },
    host: 'client', multiple: true, state: treeStateSchema, start: initialTreeState,
    title: () => ({ getSnapshot: () => t('tab'), subscribe: listener => ctx.locale.subscribe(listener) }),
  }
  ctx.effect(() => ctx.canvas.registerType(type), 'component-chat-tree: kind')
  ctx.effect(() => ctx.slots.inject('canvas.component.body', () => ctx.slots.register({
    name: 'canvas.component.body', key: implementation,
    children: {
      'sidebar.workspaces': { kind: 'single', scope: 'root', inject: sectionInject },
    },
  }, ConversationTree)), 'component-chat-tree: body')
}
