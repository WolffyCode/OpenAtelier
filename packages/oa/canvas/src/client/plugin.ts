/**
 * The canvas plugin's browser half once its Remote is mounted: connect to `canvasStore`, provide `ctx.canvas`, draw
 * the canvas in the shell's stage and the canvas button at the start of the top row, register the menus, and hold the focus for the
 * Session surfaces (G1: the command target follows the focused component). ⌘W and ⌘R ask the canvas first (G6): they
 * close the focused tab and never fall through to closing the window.
 * @module
 */
import type { Context } from '@deepseek-ai/cordis'
import type { HostObservable, Translate } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type { ShortcutCommandId } from '@deepseek-ai/dsh-client-shortcuts/client'
import {
  BAR_BUTTON_IDS, BAR_BUTTON_SLOT, BAR_CANVAS_SLOT, BAR_EDITOR_SLOT, SHELL_STAGE_SLOT, barMenuPoint, type BarsAsideService,
} from '@openatelier/shell/client/contract'
import type { ProjectColorName } from '@openatelier/ui-brand/client/palette'
import { SETTINGS_PAGES, SETTINGS_PAGE_SLOT } from '@openatelier/settings/client/contract'
import {
  CANVAS_SERVICE, COMPONENT_BODY_SLOT, COMPONENT_STARTING_SLOT, KIND_MENU_ICON, type CanvasService,
  type CardId,
} from '../contract.ts'
import type { AreaSize } from '../layout/world.ts'
import { CANVASES_SERVICE, CANVAS_LIST_COMMANDS, type CanvasesService } from '../canvases-contract.ts'
import { isPinned } from '../records.ts'
import type { CanvasId } from '../types.ts'
import { CameraController, type CameraMotion } from './camera-controller.ts'
import { CameraStore } from './camera-store.ts'
import type { DeviceStorage } from './device-storage.ts'
import { CanvasModel } from './canvas-model.ts'
import { CanvasDesigns, DEFAULT_DESIGN } from './canvas-design.ts'
import { CanvasModes, CanvasRange, startingExtent } from './canvas-modes.ts'
import { connectCanvasStore, type CanvasStoreRemote } from './connection.ts'
import { dictionaries, type CanvasLocaleKey } from './locales.ts'
import { CLOSE_CARD_COMMAND, closeCardCommand } from './close-card-command.ts'
import { REOPEN_CARD_COMMAND, reopenCardCommand } from './reopen-card-command.ts'
import type { StageShellServices } from './stage-services.ts'
import { closeAnchorIn } from './ui/close-anchor.ts'
import { followKindBarButtons } from './kind-bar-buttons.ts'
import { MINIMAP_ICON, MinimapButton } from './ui/MinimapButton.tsx'
import { newCardCommand } from './new-card-command.ts'
import { MAXIMIZE_COMMAND, maximizeCommand } from './maximize-command.ts'
import { cameraCommands } from './camera-commands.ts'
import { KeyPanModel } from './key-pan.ts'
import { canvasListCommands } from './canvas-commands.ts'
import { CanvasesModel } from './canvases-model.ts'
import { edgeDots } from './edge-dots.ts'
import { dropIntoContent } from './file-drop.ts'
import { GestureHints, lockedHint } from './gesture-hints.ts'
import { followLinkArrivalHint, followLinkLineHint, followLinkOpenHint, followLinkPicking } from './link-hints.ts'
import { pluralFormOf } from './plural.ts'
import { registerCanvasMenus } from './menus.ts'
import { CanvasBars } from './canvas-bars.ts'
import { CANVAS_ZOOM_MENU_TARGET, ZOOM_CHIP_OPENER, chooseModeCommand, registerZoomMenu } from './zoom-menu.ts'
import { derived, ValueSource } from './observable.ts'
import { resolvePageCommand, type PageCommandReasons } from './page-commands.ts'
import { pointerGestures } from './pointer-gestures.ts'
import { componentInfoFactory, componentStartingFactory } from './occurrences.ts'
import { gridType } from './grid-kind.ts'
import { TypeRegistry, type ShownLinkItem } from './registry.ts'
import { StageController } from './stage.ts'
import { CanvasButton, CanvasMenu } from './ui/CanvasMenu.tsx'
import { CanvasNamingCard } from './ui/CanvasNaming.tsx'
import { registerCanvasRowMenu, CANVAS_ROW_MENU_TARGET } from './canvas-row-menu.ts'
import { presentCanvasRemoval } from './canvas-removal.ts'
import { DesignPageModel } from './design-page-model.ts'
import { CanvasDesignPage } from './ui/CanvasDesignPage.tsx'
import { CanvasStage } from './ui/CanvasStage.tsx'
import { ZOOM_ICON, ZoomBar, ZoomChip } from './ui/Zoom.tsx'
import { CLOSE_UNDO_MS } from './card-closing.ts'
import { KIND_HEADING_ICON, KindHeadingIcon, KindMenuIcon, TAB_FILE_ICON, TabFileIcon } from './ui/KindGlyph.tsx'
import { windowForeground } from './view-signals.ts'
import type { CanvasRecordsView, WaitingWritesReport } from './records.ts'
import { WaitingWritesNotice } from './waiting-writes-notice.ts'
import { WriteOutbox, type OutboxStorage, type WriterPresence } from './write-outbox.ts'

const MS_PER_SECOND = 1000

/** The canvas's copy namespace. */
export const CANVAS_LOCALE = 'oaCanvas'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** The canvas, its cards and its menus. */
    oaCanvas: CanvasLocaleKey
  }
}

/** What the browser gives the canvas: the window, what it keeps on this device, ids and time. */
export interface CanvasEnvironment {
  readonly window: Window
  readonly storage: DeviceStorage
  readonly newId: () => string
  readonly now: () => number
  /** The camera's clock: animation frames, the time and the reduced-motion preference. */
  readonly motion: CameraMotion
  /** Where writes wait while the Host is away, and which windows are alive to own them. */
  readonly outbox: { readonly storage: OutboxStorage; readonly presence: WriterPresence }
}

/** `ctx.canvas` exposes the service contract only, not the model's view-facing members. */
function serviceOf(model: CanvasModel, stage: Pick<StageController, 'fileDrops'>): CanvasService {
  return {
    registerType: type => model.registerType(type),
    open: (request, options) => model.open(request, options),
    pickOpenChoice: componentId => model.pickOpenChoice(componentId),
    dismissOpenChoice: () => { model.dismissOpenChoice() },
    canOpen: request => model.canOpen(request),
    createCard: options => model.createCard(options),
    addComponent: (cardId, component, options) => model.addComponent(cardId, component, options),
    reveal: (target, options) => model.reveal(target, options),
    setState: (componentId, next) => model.setState(componentId, next),
    close: target => model.close(target),
    cards: model.cards,
    components: model.components,
    storedComponentsOf: kind => model.storedComponentsOf(kind),
    focused: model.focused,
    currentCanvas: model.currentCanvas,
    placesOf: request => model.placesOf(request),
    kindOf: kind => model.kindOf(kind),
    countCardsOf: pluginId => model.countCardsOf(pluginId),
    titleOf: componentId => model.titleOf(componentId),
    cardNameOf: cardId => model.cardNameOf(cardId),
    sightOf: cardId => model.sightOf(cardId),
    describePlace: place => model.describePlace(place),
    placeWords: place => model.placeWords(place),
    sideWords: side => model.sideWords(side),
    whereChooserWords: (name, count) => model.whereChooserWords(name, count),
    unfinishedOf: componentId => model.unfinishedOf(componentId),
    pointLink: (pointing) => { model.pointLink(pointing) },
    linkDestination: pointing => model.linkDestination(pointing),
    cardChoices: scene => model.cardChoices(scene),
    dropFiles: (componentId, files) => model.dropFiles(componentId, files),
    lightDrop: (target) => { stage.fileDrops.target.set(target) },
    registerEdgeMarks: source => model.registerEdgeMarks(source),
    view: { visible: model.view.visible, seen: model.view.seen },
    statusOf: cardId => model.statusOf(cardId),
    tabStatusOf: componentId => model.tabStatusOf(componentId),
  }
}

/**
 * Write where the canvas shown was left as soon as the window hides or goes away: a window closed right after a pan
 * would otherwise lose it.
 * @param window - the window.
 * @param camera - the camera store.
 * @returns the disposer.
 */
/**
 * Let files go into a card's content once the card it was just brought to has laid out (S9 L6).
 * @param window - the window.
 * @param cardId - the card.
 * @param files - the files.
 * @returns whether the card had content to take them.
 */
async function dropIntoCardOf(window: Window, cardId: CardId, files: readonly File[]): Promise<boolean> {
  await new Promise((resolve) => { window.requestAnimationFrame(resolve) })
  const card = window.document.querySelector(`[data-oa-card="${CSS.escape(cardId)}"]`)
  return card === null ? false : dropIntoContent(card, files)
}

function keepViewWhenHidden(window: Window, camera: CameraStore): () => void {
  const onHidden = (): void => {
    if (window.document.visibilityState === 'hidden') camera.flush()
  }
  const onPageHide = (): void => { camera.flush() }
  window.document.addEventListener('visibilitychange', onHidden)
  window.addEventListener('pagehide', onPageHide)
  return () => {
    window.document.removeEventListener('visibilitychange', onHidden)
    window.removeEventListener('pagehide', onPageHide)
  }
}

/** `ctx.canvases` exposes the service contract only. */
function serviceOfCanvases(canvases: CanvasesModel, modes: CanvasModes): CanvasesService {
  return {
    list: canvases.list,
    current: canvases.current,
    trash: canvases.trash,
    menu: canvases.menu,
    removal: canvases.removal,
    arrival: canvases.arrival,
    openSwitcher: () => { canvases.openSwitcher() },
    toggleMenu: () => { canvases.toggleMenu() },
    pickNext: () => { canvases.pickNext() },
    pickPrevious: () => { canvases.pickPrevious() },
    pick: (id) => { canvases.pick(id) },
    confirmPick: () => canvases.confirmPick(),
    showTrash: () => { canvases.showTrash() },
    showList: () => { canvases.showList() },
    closeMenu: () => { canvases.closeMenu() },
    naming: canvases.naming,
    openCreating: () => { canvases.openCreating() },
    openRenaming: (id) => { canvases.openRenaming(id) },
    setNamingName: (name) => { canvases.setNamingName(name) },
    chooseNamingColor: (color) => { canvases.chooseNamingColor(color) },
    previewNamingColor: (color) => { canvases.previewNamingColor(color) },
    confirmNaming: () => canvases.confirmNaming(),
    cancelNaming: () => { canvases.cancelNaming() },
    askRemove: (id) => { canvases.askRemove(id) },
    confirmRemoval: () => canvases.confirmRemoval(),
    dismissRemoval: () => { canvases.dismissRemoval() },
    switchTo: (id) => { canvases.switchTo(id) },
    createDefault: () => canvases.createDefault(),
    create: fields => canvases.create(fields),
    rename: (id, name, color) => canvases.rename(id, name, color),
    remove: id => canvases.remove(id),
    restore: id => canvases.restore(id),
    move: (id, index) => canvases.move(id, index),
    setMode: async (id, mode, from) => { await modes.setMode(id, mode, from) },
    modeChoices: modes.choices,
    registerMarks: source => canvases.registerMarks(source),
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
  const defaultName = (n: number) => t('canvas.defaultName', { n })
  // How long an undo bar's undo works, one wording for every bar (G3): closing a card, taking stacks apart.
  const undoValidFor = (ms: number) => t('undo.validFor', { seconds: ms / MS_PER_SECOND })
  const writerId = environment.newId()
  // Tells the user what became of the writes that waited for the Host; it reads the records and the model only once a
  // waiting write is refused, after both are made (restoreWaiting below runs after the model).
  const waitingReport: WaitingWritesReport = new WaitingWritesNotice({
    show: request => ctx.toasts.show(request),
    t,
    records: (): CanvasRecordsView => records.getSnapshot(),
    cardNameOf: cardId => model.cardNameOf(cardId)?.name,
  })
  const outbox = new WriteOutbox(environment.outbox.storage, environment.outbox.presence, writerId)
  const connectionOptions = { firstCanvasName: defaultName(1), now: environment.now, writerId, outbox, waitingReport }
  const connection = await connectCanvasStore(ctx.remote, store, connectionOptions).catch((error: unknown) => {
    releaseLocale()
    throw error
  })
  const { records, canvasId } = connection
  const area = new ValueSource<AreaSize>({ width: environment.window.innerWidth, height: environment.window.innerHeight })
  const designs = new CanvasDesigns(records, ctx.barArrangement.systemLayout)
  const canvases = new CanvasesModel({
    records, defaultCanvas: canvasId, storage: environment.storage, newId: environment.newId, defaultName,
    startingExtent: () => {
      const insets = ctx.barArrangement.insetsOf(designs.arrangementOf(DEFAULT_DESIGN))
      return startingExtent(designs.modeOf(DEFAULT_DESIGN), area.getSnapshot(), insets)
    },
  })
  const cameraSource = CameraStore.source()
  const hints = new GestureHints(environment.storage, ctx.toasts, t)
  const foreground = windowForeground(environment.window)
  const registry = new TypeRegistry(ctx.pluginIcons)
  // The canvas shown's mode and range (S14): the camera and the cards keep inside it.
  const range = new CanvasRange({
    records, canvas: canvases.current, area, insets: ctx.barInsets,
    insetsOn: canvas => ctx.barArrangement.insetsOf(designs.arrangementOf(canvas.id)),
  })
  // Where the cards that sit on the world are drawn, pinned ones left out; read only once the model below is made.
  // Where each card is drawn (C8b: on one screen it may be scaled from where it is stored), with its id for the mode
  // switch's sketch of what moves.
  const unpinnedCards = () => model.drawn.getSnapshot()
    .filter(card => !isPinned(card.record))
    .map(card => ({ ...card.rect, id: card.record.id }))
  // The camera reads the model only when it moves, after both are made.
  const camera: CameraController = new CameraController({
    camera: cameraSource,
    area,
    insets: () => ctx.barInsets.getSnapshot(),
    extent: () => range.extent.getSnapshot(),
    cardArea: () => range.cardArea(),
    onLocked: (refused) => {
      const hint = lockedHint(range.extent.getSnapshot().mode, refused)
      if (hint !== undefined) hints.offer(hint)
    },
    isLocked: () => model.maximized.getSnapshot() !== undefined,
    worldCards: unpinnedCards,
    motion: environment.motion,
  })
  const model: CanvasModel = new CanvasModel({
    records,
    canvas: canvases.current,
    registry,
    localHost: ctx.hosts.local,
    camera,
    extent: range.extent,
    hasStartingView: implementation => ctx.slots.entriesOfSlot(COMPONENT_STARTING_SLOT).some(entry => entry.options.key === implementation),
    notifyUnsupported: () => { ctx.contextMenus.notify(t('canvas.unsupported'), false) },
    placeCopy: t,
    cardNameCopy: {
      many: (name, count) => t('card.nameMany', { name, count }),
      blank: n => t('card.nameBlank', { n }),
    },
    newId: environment.newId,
    dropIntoCard: (cardId, files) => dropIntoCardOf(environment.window, cardId, files),
    foreground: foreground.source,
    linkOf: hostId => hostId === undefined || hostId === ctx.hosts.local ? ctx.hostStatus.local : ctx.hostStatus.of(hostId),
  })
  const views = new CameraStore({
    camera: cameraSource, canvas: canvases.current, records, focusedCardOn: canvasId => model.focusedCardOn(canvasId),
  })
  // Before anything draws the cards: what a reloaded or closed window left waiting shows at once (S16 三).
  await connection.restoreWaiting()
  // Taken while the plugin applies: a tip read later, after a close, no longer reaches the service through ctx.
  const shortcutCatalog = ctx.shortcuts.catalog
  const keysOf = (command: ShortcutCommandId): readonly string[] => shortcutCatalog.getSnapshot()
    .find(entry => entry.id === command)?.keys ?? []
  const headKeys = derived([shortcutCatalog], () => ({ maximize: keysOf(MAXIMIZE_COMMAND), close: keysOf(CLOSE_CARD_COMMAND) }))
  const isSameKeys = (left: readonly string[], right: readonly string[]) => left.join(' ') === right.join(' ')
  const commandKeys = (command: ShortcutCommandId) => derived([shortcutCatalog], () => keysOf(command), isSameKeys)
  const linkClassNames = (items: readonly ShownLinkItem[]) => items
    .map(item => item.label())
    .join(t('close.classSeparator'))
  // The zoom chip is the canvas's own button on a bar; where the bars draw it, the shell says (审查 2.4, 5.3).
  const zoomChip = () => ctx.barButtons.anchorOf(BAR_BUTTON_IDS.zoom)
  const shell: StageShellServices = {
    storage: environment.storage,
    confirm: ctx.confirm,
    toasts: ctx.toasts,
    closingCopy: {
      cardQuestion: name => t('close.cardQuestion', { name }),
      tabQuestion: name => t('close.tabQuestion', { name }),
      goingWith: () => t('close.goingWith'),
      unsaved: () => t('close.unsaved'),
      running: () => t('close.running'),
      close: () => t('close.confirm'),
      otherTabsQuestion: () => t('confirm.closeOthers'),
      closeOthers: () => t('confirm.closeOthersConfirm'),
      closed: name => t('close.closed', { name }),
      undoTip: () => t('close.undoTip', { validFor: undoValidFor(CLOSE_UNDO_MS), keys: keysOf(REOPEN_CARD_COMMAND).join('') }),
      linkedBody: count => t(`close.linkedBody.${pluralFormOf(count, ctx.locale.getLocale().active)}`, { count }),
      linkOut: (items, card) => t('close.linkOut', { classes: linkClassNames(items), card }),
      linkIn: (card, items) => t('close.linkIn', { card, classes: linkClassNames(items) }),
    },
    outOfReachDrop: () => t('drop.outOfReach'),
    sessionDropLabel: isOpenThere => t(isOpenThere ? 'drop.sessionShown' : 'drop.sessionInto'),
    zoomChip,
    closeAnchorOf: origin => closeAnchorIn(environment.window.document, origin),
    isMotionReduced: () => environment.motion.isReduced(),
  }
  const stage = new StageController(model, registry, camera, foreground.source, ctx.contextMenus, shell)
  const pageTarget = stage.pageCommandTarget()
  const keyPan = new KeyPanModel({
    motion: environment.motion,
    camera: cameraSource,
    panBy: (pointerMove) => { camera.panBy(pointerMove) },
    extent: () => range.extent.getSnapshot(),
    cardArea: () => range.cardArea(),
    showEdges: (edges) => { stage.keyPanEdges.set(edges) },
    reportArranging: (isArranging) => { stage.minimap.reportArranging(isArranging) },
    keyboard: environment.window,
    isKeyUpSent: ctx.shortcuts.platform !== 'macos',
  })
  const modes = new CanvasModes({
    range,
    records,
    canvas: canvases.current,
    camera,
    cards: canvas => model.worldPlacesOn(canvas),
    planFitInto: (canvas, bounds) => model.planFitInto(canvas, bounds),
    drawnPlaceChanges: canvas => model.drawnPlaceChanges(canvas),
    moveCards: (id, moves) => id === canvases.current.getSnapshot() ? stage.moveCardsIn(moves) : model.moveCards(id, moves),
    cardNameOf: cardId => model.cardNameOf(cardId)?.name,
    confirm: ctx.confirm,
    zoomChip,
    t,
  })
  const canvasLabel = derived([canvases.list, canvases.current, canvases.naming], () => {
    const shownId = canvases.current.getSnapshot()
    const canvas = canvases.list.getSnapshot().find(summary => summary.id === shownId)
    if (canvas === undefined) return undefined
    const naming = canvases.naming.getSnapshot()
    const isRenamingShown = naming?.mode === 'rename' && naming.canvasId === shownId
    // The window follows the card's choice, so ending a hover restores that choice and only canceling restores the saved color (S13 五).
    const color = isRenamingShown ? naming.preview ?? naming.color : canvas.color
    return { name: canvas.name, color }
  }, (left, right) => left?.name === right?.name && left?.color === right?.color)
  const canvasColor = derived([canvasLabel], () => canvasLabel.getSnapshot()?.color)
  const reasons: PageCommandReasons = {
    noFocus: () => t('command.noFocus'),
    closing: () => t('command.closing'),
    noRefresh: () => t('command.noRefresh'),
  }
  // The zoom chip on the bars opens the zoom menu from the bar into the canvas, its right edge on the chip's (S11 1.6).
  const toggleZoomMenu = (chip: HTMLElement) => { stage.toggleZoomMenu(barMenuPoint(chip)) }
  const isZoomMenuOpen = derived([stage.menuOpener], () => stage.menuOpener.getSnapshot() === ZOOM_CHIP_OPENER)
  // 「画布设计…」 of the bars' menus opens the settings on the page, while this window may read them.
  const openDesign = new ValueSource<(() => void) | undefined>(undefined)
  ctx.inject(['settingsPanel'], (scope) => {
    scope.effect(() => {
      openDesign.set(() => { scope.settingsPanel.open(SETTINGS_PAGES.canvases) })
      return () => { openDesign.set(undefined) }
    }, 'canvas: design page opener')
    const link = scope.hostStatus.local.status
    const design = new DesignPageModel({
      records, designs, shown: canvases.current,
      isConnected: derived([link], () => link.getSnapshot().state === 'connected'),
      setMode: (id, mode, ask) => modes.setMode(id, mode, undefined, ask),
      newCanvasName: () => t('design.newCanvas'),
      openMarket: () => { scope.settingsPanel.open(SETTINGS_PAGES.uiPluginsMarket) },
    })
    scope.slots.inject(SETTINGS_PAGE_SLOT, () => scope.slots.register({
      name: SETTINGS_PAGE_SLOT, key: SETTINGS_PAGES.canvases, locale: CANVAS_LOCALE,
      children: { [BAR_EDITOR_SLOT]: { kind: 'single', scope: 'root' } },
      inject: () => ({
        model: design,
        hooks: { view: design.view, question: design.question, failure: design.failure, done: design.done },
      }),
    }, CanvasDesignPage))
  })
  const minimapCommand = 'canvas.toggleMinimap' as ShortcutCommandId
  const toggleMinimap = (): void => { stage.minimap.togglePinned() }
  const releases = [
    // The grid kind is the canvas's own, there before any card opens (卡片实现规格 3.1: host.grid).
    registry.register(gridType(() => t('grid.name'))),
    ctx.reflect.provide(CANVAS_SERVICE, serviceOf(model, stage)),
    ctx.reflect.provide(CANVASES_SERVICE, serviceOfCanvases(canvases, modes)),
    ctx.canvasTone.provide(canvasColor),
    // The shown canvas's bars, kept with the canvas; the shell draws them (S11 1.4 第 6 条).
    ctx.barArrangement.provide(new CanvasBars(records, designs, canvases.current, openDesign)),
    // A maximized card is the whole window: no bar while it is (卡片实现规格 7).
    barsAsideWhileMaximized(model.maximized, ctx.barsAside),
    // ⌘W closes the focused tab the way its × does, asking first when it has not finished something (8.2).
    ctx.sidebarRight.registerPageCommandHandler({ resolve: command => resolvePageCommand(command, pageTarget, reasons) }),
    registerCanvasMenus(ctx.contextMenus, stage, { controls: ctx.barControls, visibility: ctx.barVisibility }, t),
    followLinkPicking(model.links, ctx.toasts, { t, tabName: componentId => stage.tabNameOf(componentId) }),
    followLinkLineHint(model.links, hints),
    followLinkOpenHint(model.links, hints),
    followLinkArrivalHint(model.links, ctx.toasts, t),
    stage.followListedArrivals(),
    registerZoomMenu(ctx.contextMenus, stage, {
      mode: modes.mode, setMode: async (mode) => { await modes.setMode(canvases.current.getSnapshot(), mode) },
    }, t),
    ctx.shortcuts.register(chooseModeCommand({
      label: () => t('mode.choose'),
      noChip: () => t('mode.noChip', { chooser: ctx.barControls.designName() }),
    }, zoomChip, toggleZoomMenu)),
    camera.followZoomTier(),
    () => { keyPan.stop() },
    // A range that changed (the window resized, a bar came or went, another window switched the mode) takes the camera in.
    range.extent.subscribe(() => { camera.keepInExtent() }),
    model.view.follow(),
    model.statuses.follow(),
    model.followHostLinks(),
    ctx.shortcuts.register(maximizeCommand(stage, () => t('command.maximize'), reasons.noFocus)),
    ctx.shortcuts.register(closeCardCommand(stage, {
      label: () => t('card.close'), noFocus: reasons.noFocus, whileMaximized: () => t('command.whileMaximized'),
    })),
    ctx.shortcuts.register(reopenCardCommand(stage, () => t('command.reopenCard'), () => t('command.noClosedCard'))),
    followKindBarButtons(ctx, registry, model),
    ctx.shortcuts.register({
      id: minimapCommand,
      label: () => t('command.toggleMinimap'),
      icon: MINIMAP_ICON,
      aliases: ['minimap'],
      place: { group: 'canvas', order: 170 },
      defaults: {},
      regions: ['page', 'editable', 'terminal'],
      modals: [],
      resolve: () => ({ status: 'handled', run: toggleMinimap }),
    }),
    ctx.slots.inject(BAR_BUTTON_SLOT, () => ctx.slots.register({
      name: BAR_BUTTON_SLOT, id: BAR_BUTTON_IDS.minimap, locale: CANVAS_LOCALE,
      inject: () => ({ toggle: toggleMinimap, hooks: { isPinned: stage.minimap.isPinned } }),
    }, MinimapButton)),
    ctx.barButtons.describe({
      id: BAR_BUTTON_IDS.minimap, icon: MINIMAP_ICON, command: minimapCommand, press: toggleMinimap,
    }),
    ctx.shortcuts.register(newCardCommand(stage, () => t('menu.newCard'))),
    ...cameraCommands(stage, keyPan, {
      // The commands list names what they zoom, beside 放大卡片 (画布交互规格 6.1); the zoom chip's buttons keep 放大 / 缩小.
      zoomIn: () => t('command.zoomIn'),
      zoomOut: () => t('command.zoomOut'),
      zoomInKeypad: () => t('command.zoomInKeypad'),
      zoomOutKeypad: () => t('command.zoomOutKeypad'),
      actualSize: () => t('menu.actualSize'),
      fitAll: () => t('menu.fitAll'),
      revealFocused: () => t('menu.revealFocused'),
      pan: {
        left: () => t('command.panLeft'),
        right: () => t('command.panRight'),
        up: () => t('command.panUp'),
        down: () => t('command.panDown'),
      },
      maximized: () => t('command.maximized'),
      noFocus: reasons.noFocus,
    }).map(command => ctx.shortcuts.register(command)),
    ...pointerGestures(ctx.shortcuts, {
      pan: () => t('gesture.pan'),
      zoom: () => t('gesture.zoom'),
      contextMenu: () => t('gesture.contextMenu'),
      drag: () => t('gesture.drag'),
      scroll: () => t('gesture.scroll'),
      click: () => t('gesture.click'),
    }).map(gesture => ctx.shortcuts.registerFixed(gesture)),
    ...canvasListCommands(canvases, {
      openSwitcher: () => t('canvas.openSwitcher'),
      createDefault: () => t('canvas.createDefault'),
      askRemove: () => t('canvas.askRemove'),
      openCreating: () => t('canvas.openCreating'),
      openRenaming: () => t('canvas.openRenaming'),
    }).map(command => ctx.shortcuts.register(command)),
    keepViewWhenHidden(environment.window, views),
    stage.fileDrops.follow(environment.window.document),
    stage.sessionDrops.follow(environment.window.document),
    ctx.uiSession.surfaces.registerFocusOwner({
      commandInstance: derived([model.focused], () => model.focused.getSnapshot()?.componentId),
    }),
    ctx.slots.inject(SHELL_STAGE_SLOT, () => ctx.slots.register({
      name: SHELL_STAGE_SLOT,
      locale: CANVAS_LOCALE,
      children: {
        [COMPONENT_BODY_SLOT]: { kind: 'keyed', scope: 'root', inject: { hooks: { componentInfo: componentInfoFactory } } },
        [COMPONENT_STARTING_SLOT]: { kind: 'keyed', scope: 'root', inject: { hooks: { componentStarting: componentStartingFactory } } },
      },
      inject: () => ({
        hooks: {
          drawn: model.drawn, focused: model.focused, camera: cameraSource, maximized: model.maximized, area, guides: stage.guides,
          canvas: model.currentCanvas,
          canvasColor,
          canvasLabel,
        },
        stage,
        edgeDots: edgeDots({
          marks: model.edgeMarks.merged, drawn: model.drawn, camera: cameraSource, area, insets: ctx.barInsets,
          maximized: model.maximized,
        }),
        hints,
        headKeys,
        barVisibility: ctx.barVisibility,
      }),
    }, CanvasStage)),
    ctx.slots.inject('contextMenu.icon', () => ctx.slots.register({
      name: 'contextMenu.icon',
      key: KIND_MENU_ICON,
      inject: () => ({ registry }),
    }, KindMenuIcon)),
    ctx.slots.inject('contextMenu.icon', () => ctx.slots.register({ name: 'contextMenu.icon', key: TAB_FILE_ICON }, TabFileIcon)),
    ctx.slots.inject('contextMenu.icon', () => ctx.slots.register({
      name: 'contextMenu.icon',
      key: KIND_HEADING_ICON,
      inject: () => ({ registry }),
    }, KindHeadingIcon)),
    ctx.slots.inject(BAR_BUTTON_SLOT, () => ctx.slots.register({
      name: BAR_BUTTON_SLOT,
      id: BAR_BUTTON_IDS.zoom,
      locale: CANVAS_LOCALE,
      inject: () => ({ toggleMenu: toggleZoomMenu, hooks: { camera: camera.camera, mode: modes.mode, isZoomMenuOpen } }),
    }, ZoomChip)),
    ctx.barButtons.describe({ id: BAR_BUTTON_IDS.zoom, icon: ZOOM_ICON, press: toggleZoomMenu }),
    ctx.slots.inject('contextMenu.content', () => ctx.slots.register({
      name: 'contextMenu.content',
      key: CANVAS_ZOOM_MENU_TARGET,
      locale: CANVAS_LOCALE,
      inject: () => ({
        zoomStep: (direction: 1 | -1) => { camera.zoomStep(direction) },
        hooks: { camera: camera.camera, mode: modes.mode },
      }),
    }, ZoomBar)),
    ctx.slots.inject(BAR_CANVAS_SLOT, () => ctx.slots.register({
      name: BAR_CANVAS_SLOT,
      locale: CANVAS_LOCALE,
      inject: () => ({
        toggleMenu: () => { canvases.toggleMenu() },
        hooks: {
          canvasLabel, canvasMenu: canvases.menu, canvasArrival: canvases.arrival,
          canvasMarkLevel: canvases.marks.highestElsewhere,
        },
      }),
    }, CanvasButton)),
    ctx.slots.inject('shell.overlay', () => ctx.slots.register({
      name: 'shell.overlay',
      id: 'openatelier.canvas.canvas-menu',
      locale: CANVAS_LOCALE,
      inject: () => ({
        actions: {
          pick: (id: CanvasId) => { canvases.pick(id) },
          pickNext: () => { canvases.pickNext() },
          pickPrevious: () => { canvases.pickPrevious() },
          confirmPick: () => {
            // A refused restore takes itself back in the list; the window keeps the canvas it showed.
            canvases.confirmPick().catch((error: unknown) => { console.error('canvas: switching or restoring failed', error) })
          },
          closeMenu: () => { canvases.closeMenu() },
          openRowMenu: (canvasId: CanvasId, point: { readonly x: number; readonly y: number }) => {
            ctx.contextMenus.open({ kind: CANVAS_ROW_MENU_TARGET, value: { canvasId } }, point)
          },
          openCreating: () => { canvases.openCreating() },
          showTrash: () => { canvases.showTrash() },
          showList: () => { canvases.showList() },
          movePicked: (step: -1 | 1) => {
            canvases.movePicked(step).catch((error: unknown) => { console.error('canvas: moving the canvas failed', error) })
          },
          startDragging: (id: CanvasId) => { canvases.startDragging(id) },
          dragTo: (gap: number) => { canvases.dragTo(gap) },
          dropDragged: () => {
            canvases.dropDragged().catch((error: unknown) => { console.error('canvas: moving the canvas failed', error) })
          },
          cancelDragging: () => { canvases.cancelDragging() },
        },
        now: environment.now,
        hooks: {
          canvasMenu: canvases.menu,
          canvasMenuDrag: canvases.menuDrag,
          canvasList: canvases.list,
          canvasMarks: canvases.marks.elsewhere,
          canvasShown: canvases.current,
          canvasTrash: canvases.trash,
          switchKeys: commandKeys(CANVAS_LIST_COMMANDS.openSwitcher),
        },
      }),
    }, CanvasMenu)),
    ctx.slots.inject('shell.overlay', () => ctx.slots.register({
      name: 'shell.overlay',
      id: 'openatelier.canvas.canvas-naming',
      locale: CANVAS_LOCALE,
      inject: () => ({
        actions: {
          setName: (name: string) => { canvases.setNamingName(name) },
          chooseColor: (color: ProjectColorName) => { canvases.chooseNamingColor(color) },
          previewColor: (color: ProjectColorName | undefined) => { canvases.previewNamingColor(color) },
          confirm: () => {
            canvases.confirmNaming().catch((error: unknown) => { console.error('canvas: naming the canvas failed', error) })
          },
          cancel: () => { canvases.cancelNaming() },
        },
        hooks: { canvasNaming: canvases.naming, canvasList: canvases.list },
      }),
    }, CanvasNamingCard)),
    registerCanvasRowMenu(ctx.contextMenus, canvases, t),
    presentCanvasRemoval({
      canvases,
      unfinishedOn: canvasId => model.unfinishedOn(canvasId),
      tabNameOf: tabId => stage.tabNameOf(tabId),
      cardNameOf: cardId => model.cardNameOf(cardId)?.name,
      iconOf: tabId => stage.tabIconOf(tabId),
      goTo: (canvasId, tabId) => {
        canvases.switchTo(canvasId)
        void model.reveal(tabId, { userInitiated: true, focus: true })
      },
    }, { confirm: ctx.confirm, toasts: ctx.toasts, t }),
  ]
  return async () => {
    stage.dispose()
    for (const release of releases.toReversed()) release()
    views.dispose()
    foreground.dispose()
    await connection.dispose()
    releaseLocale()
  }
}

/**
 * Hold the bars aside while a card is maximized (卡片实现规格 7, owner 2026-12-19: 放大就是完全全屏), and give them back
 * when it is restored; the canvas's 隐藏边栏 is not touched.
 * @param maximized - the maximized card, if any.
 * @param aside - the shell's bars aside.
 * @returns what stops following, giving the bars back.
 */
function barsAsideWhileMaximized(maximized: HostObservable<CardId | undefined>, aside: BarsAsideService): () => void {
  let giveBack: (() => void) | undefined
  const follow = () => {
    const isMaximized = maximized.getSnapshot() !== undefined
    if (isMaximized && giveBack === undefined) giveBack = aside.setAside()
    if (isMaximized || giveBack === undefined) return
    giveBack()
    giveBack = undefined
  }
  const stop = maximized.subscribe(follow)
  follow()
  return () => {
    stop()
    giveBack?.()
  }
}
