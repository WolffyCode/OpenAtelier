/**
 * Canvas registration of the file tree tab: the kind `openatelier.files`, its body, and `ctx.files`. A file is opened
 * through `ctx.editor`, the file plugin's service, while that plugin is there; the tree does without it otherwise.
 * @module
 */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@openatelier/canvas/client/canvases-contract'
import type { CanvasComponentType } from '@openatelier/canvas/client/contract'
import { derived, ValueSource } from '@openatelier/canvas/client/observable'
import { TabSessions } from '@openatelier/canvas/client/tab-sessions'
import type { EditorService } from '@openatelier/component-editor/client/contract'
import { workspaceTitleOf } from '@deepseek-ai/dsh-util-workspace-path'
import { FILES_IMPLEMENTATION, FILES_KIND, FILES_SERVICE, type FilesKind, type FilesTabState } from '../contract.ts'
import { dictionaries } from './locales.ts'
import { TreeLifetime } from './lifetime.ts'
import { createFilesService, stateBeside } from './service.ts'
import { filesStateSchema } from './state.ts'
import { FilesTab, type FilesInjected } from './view/FilesTab.tsx'

/** The copy namespace of the file tree tab. */
const LOCALE = 'oaFiles'
/** Where the kind sits in a grid: after the conversation tree (1000), before the terminal (1100). */
const GRID_ORDER = 1050
const DEFAULT_SIZE = { w: 320, h: 480 }
const MIN_SIZE = { w: 220, h: 180 }

declare module '@openatelier/canvas/client/contract' {
  interface CanvasComponentStateMap {
    [FILES_KIND]: FilesTabState
  }
}

/** Services required to show directories and to offer them as `ctx.files`. */
export const inject = ['canvas', 'canvases', 'slots', 'locale']

/**
 * Offer file trees to the canvas and to other plugins.
 * @param ctx - browser plugin scope.
 */
export function apply(ctx: Context): void {
  ctx.effect(() => ctx.locale.register(LOCALE, dictionaries), 'component-files: locale')
  const t = ctx.locale.bind(LOCALE)
  const trees = new TabSessions({
    canvas: ctx.canvas, trash: ctx.canvases.trash, kind: FILES_KIND, create: () => new TreeLifetime(),
  })
  ctx.effect(() => () => { trees.dispose() }, 'component-files: trees')
  const editor = new ValueSource<EditorService | undefined>(undefined)
  ctx.inject(['editor'], (withEditor) => {
    withEditor.effect(() => {
      editor.set(withEditor.editor)
      return () => { editor.set(undefined) }
    }, 'component-files: file service')
  })
  const files = createFilesService(ctx.canvas)
  ctx.effect(() => ctx.reflect.provide(FILES_SERVICE, files), 'component-files: service')
  const type: CanvasComponentType<FilesKind> = {
    kind: FILES_KIND, implementation: FILES_IMPLEMENTATION, label: () => t('kind'), glyph: 'g-folder', color: 'apricot-light',
    order: GRID_ORDER, defaultSize: DEFAULT_SIZE, minSize: MIN_SIZE,
    // The directory is on the computer the card is on; the tab records which one, for when cards can be on others.
    host: 'per-host', multiple: true, state: filesStateSchema,
    start: ({ near }) => stateBeside(ctx.canvas, near),
    title: ({ state }) => derived([ctx.locale], () => state.directory === undefined
      ? t('kind')
      // The root of a disk has no name of its own.
      : workspaceTitleOf(state.directory) || state.directory),
  }
  ctx.effect(() => ctx.canvas.registerType(type), 'component-files: kind')
  const injected: FilesInjected = { files, trees, editor }
  ctx.effect(() => ctx.slots.inject('canvas.component.body', () => ctx.slots.register({
    name: 'canvas.component.body', key: FILES_IMPLEMENTATION, locale: LOCALE, inject: () => injected,
  }, FilesTab)), 'component-files: body')
}
