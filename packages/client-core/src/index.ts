export {
  APP_UPDATE_NOT_CONNECTED,
  appUpdateSignalOf,
  AppUpdateService,
  changesSince,
  type AppUpdateSignal,
  type AppUpdateView,
} from './app-update/app-update-service.ts';
export {
  AppearanceRuntimeService,
  type AppearanceServiceOptions,
  type ColorSchemeSource,
} from './appearance/appearance-service.ts';
export { appearanceStyleText } from './appearance/appearance-style.ts';
export { BUILT_IN_THEMES } from './appearance/built-in-themes.ts';
export { resolveAppearance, type AppearanceInput } from './appearance/resolve-appearance.ts';
export {
  ConfigService,
  type ConfigCache,
  type ConfigServiceOptions,
} from './config/config-service.ts';
export {
  ConversationsService,
  type ConversationsOptions,
} from './conversations/conversations-service.ts';
export type {
  ClientIdentity,
  ConnectionPlatform,
  HostConnectionOptions,
} from './hosts/host-connection.ts';
export { HostsService } from './hosts/hosts-service.ts';
export {
  createWebSocketConnector,
  type HostTransport,
  type TransportConnector,
  type TransportEvents,
  type WebSocketConstructorLike,
  type WebSocketLike,
} from './hosts/transport.ts';
export {
  canvasIdSchema,
  cardIdSchema,
  createCanvasId,
  createCardId,
  createTabId,
  isCanvasId,
  isCardId,
  isTabId,
  tabIdSchema,
} from './ids.ts';
export {
  boundsOf,
  cameraPlannedInView,
  canvasViewOf,
  CARD_GAP,
  cardPixelSize,
  cellSizeOf,
  cellSpanOf,
  clampZoom,
  HOME_CAMERA,
  isPointInRect,
  isSameRect,
  rectsOverlap,
  screenPointOf,
  screenViewOf,
  viewAreaOf,
  viewportOf,
  VISIBLE_COLS,
  worldPointAt,
  ZOOM_MAX,
  ZOOM_MIN,
  zoomCameraAt,
  type AreaSize,
  type Camera,
  type CanvasView,
  type CellSize,
  type ResizeEdge,
  type ScreenView,
  type WorldPoint,
  type WorldRect,
} from './layout/world.ts';
export {
  cameraAtActualSize,
  cameraBetween,
  cameraCenteredOn,
  cameraFitting,
  cameraRevealing,
  cameraShowing,
  easeInOutCubic,
  flightDurationOf,
  visibleShareOf,
  zoomAfter,
  zoomTierOf,
  type ZoomCommand,
  type ZoomTier,
} from './layout/camera.ts';
export { gridRects, rowRects, stackedCardIds, unstackedRects } from './layout/arrange.ts';
export { cardsByRecentUse, cardsInPositionOrder, topCardAt } from './layout/card-order.ts';
export {
  minimapProjectionOf,
  minimapRectOf,
  worldAtMinimap,
  type MinimapProjection,
} from './layout/minimap.ts';
export {
  cardIdsInView,
  cardIdsWanted,
  isSameIds,
  mountNextWaiting,
  nextUnmountAt,
  NO_DRAWN_CARDS,
  PARK_MS,
  SETTLE_AFTER_ZOOM_MS,
  settleDrawnCards,
  unmountLongParked,
  type DrawnCards,
} from './layout/culling.ts';
export { isClearSpot, placeBeside, placeInView, placeNear } from './layout/placement.ts';
export {
  MOVE_SNAP_EDGES,
  SNAP_SCREEN_PX,
  snapRect,
  type SnapEdge,
  type SnapGuide,
} from './layout/snapping.ts';
export {
  canvasListModel,
  type CanvasListHandle,
  type CanvasListState,
  type CanvasSummary,
} from './models/canvas-list-model.ts';
export type { BesideCard, CardMove, TabDestination } from './models/canvas-commands.ts';
export { canvasModel, type CanvasHandle } from './models/canvas-model.ts';
export {
  BLANK_CARD_SIZE,
  groupCardsSchema,
  jumpRuleSchema,
  jumpRulesSchema,
  TAB_ALIAS_MAX_LENGTH,
  tidyTabAlias,
  topZOf,
  type BlankTabState,
  type CanvasState,
  type CardState,
  type ContentTabState,
  type JumpRule,
  type NewTab,
  type TabState,
} from './models/canvas-state.ts';
export {
  createModelInstance,
  ReadOnlyError,
  type ModelInstance,
  type ModelInstanceOf,
  type ModelInstanceOptions,
} from './models/model-instance.ts';
export {
  hasCardLinks,
  linksOfCanvas,
  linksOfCard,
  type CardLinks,
  type JumpLink,
} from './routing/jump-links.ts';
export {
  boundGroupsOf,
  colorSlotOf,
  declaredOpenOf,
  factoryRuleOf,
  groupCardOf,
  jumpFeaturesOf,
  ownRuleOf,
  ruleOf,
  rulesForChoice,
  rulesForDismissingAutoChange,
  rulesForSameCard,
  type JumpFeature,
  type JumpFeatureState,
  type JumpRuleChanges,
  type JumpRules,
  type OpensLookup,
  type SameCardToggle,
  type TargetChoice,
} from './routing/jump-rules.ts';
export type { OpenDelivery } from './routing/open-delivery.ts';
export { FilePickerRegistryService } from './overlays/file-picker-service.ts';
export { createClientAppInfo, TEST_APP } from './plugins/app-info.ts';
export {
  PageActivator,
  type BuiltInPlugin,
  type PageActivatorOptions,
} from './plugins/page-activator.ts';
export { PageLoader, type PageLoaderOptions } from './plugins/page-loader.ts';
export { startPagePlugins, type PagePluginsParts } from './plugins/page-plugins.ts';
export {
  PLUGIN_MARKET_NOT_CONNECTED,
  PluginMarketService,
  type PluginMarketMethod,
  type PluginMarketView,
} from './plugins/plugin-market-service.ts';
export {
  PluginTable,
  type PageStartStatus,
  type PluginActivity,
  type PluginIdentity,
  type TableEntry,
} from './plugins/plugin-table.ts';
export {
  createTestLocalHost,
  createTestPageLoader,
  provideTestPageKernel,
  testPageFileUrl,
  testRegistryEntryOf,
  TEST_PAGE_ORIGIN,
  type PageStartReport,
  type TestLocalHost,
  type TestPluginSpec,
} from './plugins/testing.ts';
export { OverlayRegistryService, type OverlaySession } from './overlays/overlay-service.ts';
export type { FocusEvent, OpenEvent, TabSource } from './runtime/open-router.ts';
export { CardTypeRegistryService } from './registries/card-type-registry.ts';
export {
  ChatRendererRegistryService,
  FAILURES_BEFORE_DISABLED,
} from './registries/chat-renderer-registry.ts';
export { ComponentRegistryService } from './registries/component-registry.ts';
export { ThemeRegistryService } from './registries/theme-registry.ts';
export { describeTab, type DescribeTabInput, type TabDisplay } from './runtime/tab-display.ts';
export {
  listTabMenuItems,
  type ListTabMenuItemsInput,
  type TabMenuItem,
} from './runtime/tab-menu-items.ts';
export { isWaitingContent, type TabContent, type WaitingContent } from './runtime/tab-content.ts';
export {
  createClientRoot,
  startWorkbench,
  WorkbenchRuntime,
  type CreateBlankCardInput,
  type FillBlankTabInput,
  type WorkbenchOptions,
} from './runtime/workbench-runtime.ts';
export type { SettingsCard, SettingsColumn } from './settings/settings-contents.ts';
export {
  SettingsPageService,
  type SettingsOpenEvent,
  type SettingsPageState,
} from './settings/settings-page.ts';
export {
  SettingsTabRegistryService,
  type SettingsTabBadge,
  type SettingsTabBadgeSource,
  type SettingsTabGroup,
  type SystemSettingsTab,
} from './settings/settings-tab-registry.ts';
export { ShortcutCatalogService } from './shortcuts/shortcut-catalog.ts';
export type { TabNotice } from './storage/change-tracker.ts';
export {
  StateService,
  cachedStateSchema,
  type CachedState,
  type StateCache,
  type StateCacheKey,
  type StateServiceOptions,
} from './state/state-service.ts';
export {
  createManualLifecycle,
  createManualScheduler,
  createMemoryLockHub,
  createMemoryPage,
  createMemoryStorageHub,
  type ManualLifecycle,
  type ManualScheduler,
  type MemoryLockHub,
  type MemoryPage,
  type MemoryStorageHub,
} from './storage/memory-platform.ts';
export type {
  PersistenceStatus,
  ReadOnlyReason,
  WorkbenchPersistence,
} from './storage/persistence.ts';
export {
  StorageWriteError,
  type EditLock,
  type Lifecycle,
  type LockMode,
  type Scheduler,
  type StashedWrites,
  type StorageFailureKind,
  type StorageOpening,
  type StoragePlatform,
  type StorageUpdate,
  type WorkbenchStorage,
} from './storage/platform.ts';
export {
  changeOf,
  META_KEY,
  parseStashedWrites,
  STORE_NAMES,
  TAB_STATES_BY_CANVAS,
  WORKBENCH_DATABASE,
  type CanvasRecord,
  type MetaRecord,
  type QuarantineRecord,
  type StorageChange,
  type StoredEntry,
  type StoredSnapshot,
  type TabStateRecord,
  type WriteBatch,
} from './storage/records.ts';
export { WORKBENCH_STORAGE_VERSION } from './storage/schema.ts';
export type { SaveProblem } from './storage/write-queue.ts';
export { epochOf } from './storage/repair.ts';
