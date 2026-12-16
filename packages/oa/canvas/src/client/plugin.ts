/**
 * The canvas plugin's browser half once its Remote is mounted: connect to `canvasStore`, provide `ctx.canvas`, draw
 * the canvas in the shell's stage and the canvas name in the island, register the menus, and hold the focus for the
 * Session surfaces (G1: the command target follows the focused component). ⌘W and ⌘R ask the canvas first (G6): they
 * close the focused tab and never fall through to closing the window.
 * @module
 */
import type { Context } from '@deepseek-ai/cordis'
import type { Translate } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type {} from '@deepseek-ai/dsh-client-shortcuts/client'
import { ISLAND_CANVAS_SLOT, SHELL_STAGE_SLOT } from '@openatelier/shell/client/contract'
import {
  CANVAS_SERVICE, COMPONENT_BODY_SLOT, COMPONENT_CREATE_SLOT, COMPONENT_ICON_SLOT, type CanvasService,
} from '../contract.ts'
import type { AreaSize } from '../layout/world.ts'
import { CameraStore, type CameraStorage } from './camera-store.ts'
import { CanvasModel } from './canvas-model.ts'
import { connectCanvasStore, type CanvasStoreRemote } from './connection.ts'
import { dictionaries, type CanvasLocaleKey } from './locales.ts'
import { maximizeCommand } from './maximize-command.ts'
import { cameraCommands } from './camera-commands.ts'
import { GestureHints } from './gesture-hints.ts'
import { registerCanvasMenus } from './menus.ts'
import { derived, ValueSource } from './observable.ts'
import { resolvePageCommand, type PageCommandReasons } from './page-commands.ts'
import { componentCreateFactory, componentInfoFactory } from './occurrences.ts'
import { TypeRegistry } from './registry.ts'
import { StageController } from './stage.ts'
import { CanvasName } from './ui/CanvasName.tsx'
import { CanvasStage } from './ui/CanvasStage.tsx'
import { windowForeground } from './view-signals.ts'

/** The canvas's copy namespace. */
export const CANVAS_LOCALE = 'oaCanvas'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** The canvas, its cards and its menus. */
    oaCanvas: CanvasLocaleKey
  }
}

/** What the browser gives the canvas: the window, where the camera is kept, ids and time. */
export interface CanvasEnvironment {
  readonly window: Window
  readonly storage: CameraStorage
  readonly newId: () => string
  readonly now: () => number
}

/** `ctx.canvas` exposes the service contract only, not the model's view-facing members. */
function serviceOf(model: CanvasModel): CanvasService {
  return {
    registerType: type => model.registerType(type),
    open: (request, options) => model.open(request, options),
    canOpen: request => model.canOpen(request),
    createCard: options => model.createCard(options),
    addComponent: (cardId, component, options) => model.addComponent(cardId, component, options),
    reveal: (target, options) => model.reveal(target, options),
    close: target => model.close(target),
    cards: model.cards,
    components: model.components,
    focused: model.focused,
    currentCanvas: model.currentCanvas,
  }
}

/**
 * Install the canvas.
 * @param ctx - the plugin context, with `slots`, `contextMenus`, `hosts`, `uiSession`, `sidebarRight`, `locale` and
 *   `remote`.
 * @param store - the mounted `canvasStore` Remote.
 * @param environment - the window and its storage.
 * @returns the disposer.
 */
export async function installCanvas(ctx: Context, store: CanvasStoreRemote, environment: CanvasEnvironment): Promise<() => Promise<void>> {
  const releaseLocale = ctx.locale.register(CANVAS_LOCALE, dictionaries)
  const t: Translate<CanvasLocaleKey> = ctx.locale.bind(CANVAS_LOCALE)
  const connection = await connectCanvasStore(ctx.remote, store, { firstCanvasName: t('canvas.defaultName'), now: environment.now }).catch((error: unknown) => {
    releaseLocale()
    throw error
  })
  const { records, canvasId } = connection
  const camera = new CameraStore(canvasId, environment.storage)
  const hints = new GestureHints(environment.storage)
  const area = new ValueSource<AreaSize>({ width: environment.window.innerWidth, height: environment.window.innerHeight })
  const foreground = windowForeground(environment.window)
  const registry = new TypeRegistry()
  const model = new CanvasModel({
    records,
    canvasId,
    registry,
    localHost: ctx.hosts.local,
    viewport: { camera, area },
    hasCreateView: implementation => ctx.slots.entriesOfSlot(COMPONENT_CREATE_SLOT).some(entry => entry.options.key === implementation),
    notifyUnsupported: () => { ctx.contextMenus.notify(t('canvas.unsupported'), false) },
    newId: environment.newId,
  })
  const stage = new StageController(model, registry, { camera, area }, canvasId, foreground.source, (target, point) => {
    ctx.contextMenus.open(target, point)
  })
  const canvasLabel = derived([records], () => {
    const canvas = records.getSnapshot().canvases.get(canvasId)
    return canvas === undefined ? undefined : { name: canvas.name, color: canvas.color }
  }, (left, right) => left?.name === right?.name && left?.color === right?.color)
  const reasons: PageCommandReasons = {
    noFocus: () => t('command.noFocus'),
    closing: () => t('command.closing'),
    noRefresh: () => t('command.noRefresh'),
  }
  const releases = [
    ctx.reflect.provide(CANVAS_SERVICE, serviceOf(model)),
    ctx.sidebarRight.registerPageCommandHandler({ resolve: command => resolvePageCommand(command, model, reasons) }),
    registerCanvasMenus(ctx.contextMenus, stage, t),
    stage.followZoomTier(),
    ctx.shortcuts.register(maximizeCommand(stage, () => t('card.maximize'), reasons.noFocus)),
    ...cameraCommands(stage, {
      zoomIn: () => t('menu.zoomIn'),
      zoomOut: () => t('menu.zoomOut'),
      actualSize: () => t('menu.actualSize'),
      fitAll: () => t('menu.fitAll'),
      revealFocused: () => t('menu.revealFocused'),
      maximized: () => t('command.maximized'),
      noFocus: reasons.noFocus,
    }).map(command => ctx.shortcuts.register(command)),
    ctx.uiSession.surfaces.registerFocusOwner({
      commandInstance: derived([model.focused], () => model.focused.getSnapshot()?.componentId),
    }),
    ctx.slots.inject(SHELL_STAGE_SLOT, () => ctx.slots.register({
      name: SHELL_STAGE_SLOT,
      locale: CANVAS_LOCALE,
      children: {
        [COMPONENT_BODY_SLOT]: { kind: 'keyed', scope: 'root', inject: { hooks: { componentInfo: componentInfoFactory } } },
        [COMPONENT_CREATE_SLOT]: { kind: 'keyed', scope: 'root', inject: { hooks: { componentCreate: componentCreateFactory } } },
        [COMPONENT_ICON_SLOT]: { kind: 'keyed', scope: 'root' },
      },
      inject: () => ({
        hooks: { drawn: model.drawn, focused: model.focused, camera, maximized: model.maximized, area, guides: stage.guides },
        stage,
        hints,
      }),
    }, CanvasStage)),
    ctx.slots.inject(ISLAND_CANVAS_SLOT, () => ctx.slots.register({
      name: ISLAND_CANVAS_SLOT,
      inject: () => ({ hooks: { canvasLabel } }),
    }, CanvasName)),
  ]
  return async () => {
    for (const release of releases.toReversed()) release()
    camera.dispose()
    foreground.dispose()
    await connection.dispose()
    releaseLocale()
  }
}
