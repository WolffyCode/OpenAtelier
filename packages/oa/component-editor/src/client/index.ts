/**
 * Canvas registration of the file tab: the kind `openatelier.editor`, its body, and `ctx.editor`, the service every file
 * is opened through.
 * @module
 */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-resources/client'
import type {} from '@deepseek-ai/dsh-client-ui-context-menu/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@openatelier/canvas/client/canvases-contract'
import { CANVAS_EXCERPT_MENU_TARGET, type CanvasComponentType } from '@openatelier/canvas/client/contract'
import { TabSessions } from '@openatelier/canvas/client/tab-sessions'
import { CHAT_SCENES, type AddressTarget } from '@openatelier/component-chat/contract'
import type {} from '@openatelier/component-chat/client/service'
import { declarePluginIcon } from '@openatelier/ui-brand/client/plugin-icons'
import { settledPath } from './path.ts'
import { isAbsoluteWorkspacePath, parseFileAddress, workspaceTitleOf } from '@deepseek-ai/dsh-util-workspace-path'
import {
  EDITOR_IMPLEMENTATION, EDITOR_KIND, EDITOR_SERVICE, type EditorKind, type EditorTabState,
} from '../contract.ts'
import { FileCards } from './file-cards.ts'
import { dictionaries } from './locales.ts'
import { createEditorService } from './service.ts'
import { EditorSession } from './sessions.ts'
import { editorStateSchema } from './state.ts'
import { EditorTab, type EditorInjected } from './view/EditorTab.tsx'

/** The copy namespace of the file tab. */
const LOCALE = 'oaEditor'
/** A page of text reads well here, and a document's pages at a glance. */
const DEFAULT_SIZE = { w: 560, h: 480 }
/** Below this the toolbar leaves the path no room to speak of. */
const MIN_SIZE = { w: 280, h: 200 }

declare module '@openatelier/canvas/client/contract' {
  interface CanvasComponentStateMap {
    [EDITOR_KIND]: EditorTabState
  }
}

function fileOf({ address }: AddressTarget): EditorTabState | undefined {
  const file = parseFileAddress(address)
  if (!file || !isAbsoluteWorkspacePath(file.path)) return undefined
  return { path: settledPath(file.path) }
}

/** The plugin's package name, under which it gives its icon. */
const PLUGIN = '@openatelier/component-editor'

/** Services required to show files and to offer them as `ctx.editor`. */
export const inject = ['canvas', 'canvases', 'contextMenus', 'slots', 'locale', 'resources']

/**
 * Offer files to the canvas and to other plugins.
 * @param ctx - browser plugin scope.
 */
export function apply(ctx: Context): void {
  declarePluginIcon(ctx, PLUGIN, { glyph: 'g-code', color: 'lime' })
  ctx.effect(() => ctx.locale.register(LOCALE, dictionaries), 'component-editor: locale')
  const t = ctx.locale.bind(LOCALE)
  const sessions = new TabSessions<EditorSession>({
    canvas: ctx.canvas,
    trash: ctx.canvases.trash,
    kind: EDITOR_KIND,
    create: (tab) => {
      const state = editorStateSchema.safeParse(tab.state)
      return state.success ? new EditorSession(tab.id, state.data, ctx.resources) : undefined
    },
  })
  const cards = new FileCards(ctx.canvas)
  ctx.effect(() => () => {
    cards.dispose()
    sessions.dispose()
  }, 'component-editor: sessions')
  ctx.effect(() => ctx.reflect.provide(EDITOR_SERVICE, createEditorService(ctx.canvas, sessions, cards)), 'component-editor: service')
  const type: CanvasComponentType<EditorKind> = {
    kind: EDITOR_KIND, implementation: EDITOR_IMPLEMENTATION, label: () => t('kind'), plugin: PLUGIN,
    defaultSize: DEFAULT_SIZE, minSize: MIN_SIZE,
    // The file is on the computer the card is on; the tab records which one, for when cards can be on others.
    host: 'per-host', multiple: true, state: editorStateSchema,
    accepts: {
      [CHAT_SCENES.code]: fileOf,
      [CHAT_SCENES.document]: fileOf,
      [CHAT_SCENES.image]: fileOf,
    },
    inGrid: false,
    // Two cards merged into one keep one tab per file.
    identity: state => state.path,
    mergeSame: present => present,
    iconFile: state => state.path,
    title: ({ state }) => {
      const title = workspaceTitleOf(state.path)
      return { getSnapshot: () => title, subscribe: () => () => {} }
    },
  }
  ctx.effect(() => ctx.canvas.registerType(type), 'component-editor: kind')
  ctx.effect(() => ctx.slots.inject('canvas.component.body', () => ctx.slots.register({
    name: 'canvas.component.body', key: EDITOR_IMPLEMENTATION, locale: LOCALE, inject: (): EditorInjected => ({
      sessions,
      // Whoever takes excerpts lists where they can go; without one the selection offers nothing.
      offerExcerpt: (excerpt, point) => {
        const { registeredKinds } = ctx.contextMenus
        if (!registeredKinds.getSnapshot().includes(CANVAS_EXCERPT_MENU_TARGET)) return false
        ctx.contextMenus.open({ kind: CANVAS_EXCERPT_MENU_TARGET, value: excerpt }, point)
        return true
      },
    }),
  }, EditorTab)), 'component-editor: body')
}
