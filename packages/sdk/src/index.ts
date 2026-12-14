export {
  CONFIG_SCOPES,
  configPaths,
  defineConfig,
  type ConfigDefinition,
  type ConfigScope,
} from '@openatelier/config';
export * from '@openatelier/protocol';
export type { Context } from 'cordis';
export { z } from 'zod';
export {
  CARD_COLORS,
  defineCardType,
  type CardColor,
  type CardTypeDefinition,
} from './card-type.ts';
export {
  defineComponent,
  type CommandInvocation,
  type ComponentDefinition,
  type ComponentSpec,
  type MenuContribution,
  type ShortcutContribution,
  type TabInfo,
  type ViewSlot,
} from './component.ts';
export {
  cleanFontName,
  DARK_THEME_ID,
  DEFAULT_CODE_FONT_STACK,
  DEFAULT_UI_FONT_STACK,
  FONT_SIZE_LIMITS,
  fontStackOf,
  LIGHT_THEME_ID,
  MAX_FONT_NAME_LENGTH,
  SYSTEM_THEME,
  TEXT_SIZE_NAMES,
  type AppearanceService,
  type FontSizeLimits,
  type ResolvedAppearance,
  type TextSizeName,
} from './appearance.ts';
export { createCancellation, type Cancellation } from './cancellation.ts';
export { assertConfigAccess } from './config-access.ts';
export {
  appearanceConfig,
  generalConfig,
  keybindingsConfig,
  keyboardSettingsOf,
  STARTUP_CANVASES,
  type AppearanceValues,
  type StartupCanvas,
} from './config-categories.ts';
export type { ConfigStore, HostConfigStore, ScopedConfigStore } from './config.ts';
export { GRID_ROWS, MIN_CARD_SIZE, type GridSize } from './grid.ts';
export type {
  CallOptions,
  HostConnectionInfo,
  HostConnections,
  HostConnectionState,
  HostEndpoint,
  HostRef,
  HostRejection,
  ServiceProxy,
  TopicHandle,
  TopicListener,
  TopicOpeningEvent,
  WithHost,
} from './hosts.ts';
export {
  canvasIdSchema,
  cardIdSchema,
  createCanvasId,
  createCardId,
  createGroupId,
  createTabId,
  isCanvasId,
  isCardId,
  isTabId,
  tabIdSchema,
  type BrandedId,
  type CanvasId,
  type CardId,
  type TabId,
} from './ids.ts';
export {
  createModelInstance,
  ReadOnlyError,
  type ModelInstance,
  type ModelInstanceOf,
  type ModelInstanceOptions,
} from './model-instance.ts';
export { createChangeNotifier, type ChangeNotifier } from './notifier.ts';
export {
  defineMessages,
  formatLocalizedMessage,
  formatMessage,
  localeFromLanguageTag,
  resolveText,
  type Messages,
} from './messages.ts';
export {
  defineModel,
  type CancelSignal,
  type CommandContext,
  type CommandImplementations,
  type CommandSpec,
  type CommandSpecs,
  type ModelDefinition,
  type ModelHandle,
  type ModelHandleOf,
  type ModelParts,
  type Visibility,
} from './model.ts';
export {
  declaredOpenOf,
  REVEAL_COMMAND,
  revealCommandOf,
  type FocusResult,
  type OpenDefault,
  type OpenLabel,
  type OpenLocation,
  type OpenPlacement,
  type OpenRequest,
  type OpenResult,
  type OpenService,
  type OpensDeclaration,
} from './open.ts';
export type { PlatformCapabilities } from './platform.ts';
export {
  isPluginDiagnosticCode,
  PLUGIN_DIAGNOSTIC_CODES,
  PLUGIN_MAX_FAILURES,
  PLUGIN_API_LEVELS,
  type AppInfo,
  type PluginDiagnostic,
  type PluginDiagnosticCode,
  type PluginCaller,
  type PluginSelf,
} from './plugin-api.ts';
export {
  defineExtensionPoint,
  type EntryOf,
  type ExtensionItem,
  type ExtensionPointContract,
  type ExtensionPointReader,
  type RuntimeOf,
} from './extensions.ts';
export { type SecretListing, type SecretsApi } from './secrets.ts';
export {
  checkExtensionEntry,
  comparePluginKinds,
  dependencyViolations,
  facadeStatusOf,
  isCallerAllowed,
  isExtensionPointDeclared,
  isServiceDeclared,
  occupantOf,
  wantedServiceVersion,
  type AllowRules,
  type DependencyViolation,
  type EntryRejection,
  type RuleOccupant,
  type RulePlugin,
  type RulePoint,
  type RuleStrictness,
} from './plugin-rules.ts';
export type {
  HostPluginContext,
  LocalServiceFacade,
  PagePluginContext,
  PageServiceFacade,
  PluginContextBase,
  ProvidedService,
  ProvideOptions,
} from './plugin-context.ts';
export { pageContractOf, type PageContract, type PageFacade } from './page-contract.ts';
export { readOr } from './component-callback.ts';
export type {
  ComponentHostCallbacks,
  ComponentMountInput,
  ComponentRelease,
  MountedComponent,
} from './component-mount.ts';
export { isSameJson } from './same-json.ts';
export { isShowing, revealIn, type ShownThing } from './shown-content.ts';
export {
  describeTab,
  tabCallbackReporter,
  type DescribeTabInput,
  type TabDisplay,
} from './tab-display.ts';
export {
  avoidContract,
  NO_AVOID_AREA,
  notificationsContract,
  settingsEntryContract,
  storageContract,
  windowContract,
  type AvoidApi,
  type AvoidArea,
  type NotificationsApi,
  type SettingsEntryApi,
  type SettingsEntryBadge,
  type SettingsEntryDestination,
  type StorageApi,
  type WindowApi,
} from './shell-page-services.ts';
export {
  clearOfControlsBand,
  NO_INSETS,
  type Insets,
  type PixelRect,
  type PixelSize,
  type WindowEdge,
} from './window-geometry.ts';
export {
  closeSettingsIfOpen,
  isSettingsOpenNow,
  isWaitingForSettings,
  settingsAnchorReporter,
  settingsBadgeNow,
  subscribeSettingsBadge,
  subscribeSettingsOpen,
  subscribeSettingsWaiting,
  toggleSettingsOrSafeMode,
  TOGGLE_SETTINGS_COMMAND,
  withSettingsOrSafeMode,
  type SettingsAnchorReporter,
} from './settings-entry-access.ts';
export {
  defineShellCommands,
  effectiveKeys,
  formatShortcut,
  hasCommandModifier,
  heldModifierCapsOf,
  isTextEditingKey,
  isTextEditingShortcut,
  matchesShortcut,
  resolveKeyPress,
  resolveShortcut,
  SHELL_SHORTCUT_OWNER,
  shortcutCapsOf,
  shortcutIdOf,
  shortcutOf,
  type KeyboardPlatform,
  type KeyboardSettings,
  type KeyPress,
  type KeyPressContext,
  type KeyResolution,
  type RegisteredCommand,
  type ShellCommand,
  type ShellCommandSpec,
  type ShellCommandTable,
  type ShortcutBinding,
  type ShortcutLayer,
  type ShortcutOverrides,
  type ShortcutScope,
} from './shortcut.ts';
export {
  HOST_STOP_TIMEOUT_MS,
  type CallContext,
  type MethodImplementation,
  type ServiceImplementation,
  type SourcePosition,
  type TopicImplementation,
  type TopicOpening,
  type TopicRequest,
  type TopicSink,
  type TopicSubscription,
} from './remote.ts';
export { APP_SHARED_MODULES, SHARED_MODULES, type SharedModuleName } from './shared-modules.ts';
export { relativeTimeOf, type RelativeTime } from './relative-time.ts';
export type { CardTypeRegistry, ComponentRegistry } from './registries.ts';
export { LAYER_IDS, type LayerId, type LayerMount } from './window-layers.ts';
export type { PluginPrefs } from './plugin-prefs.ts';
export type { PluginTesting } from './plugin-testing.ts';
export {
  defineState,
  defaultStateValue,
  isSameStateVersion,
  isStateDefinition,
  isStatesDeclaration,
  parseStateJson,
  parseStateValue,
  readStateValue,
  readStoredState,
  registerOnCaller,
  storedStateSchema,
  type StateDefinition,
  type StateReading,
  type StateSpec,
  type StateStore,
  type StateUpdate,
  type StateUpdater,
  type StateValueReader,
  type StoredState,
} from './state.ts';
export type {
  CatalogedShortcut,
  GlobalShortcut,
  ShortcutCatalog,
  ShortcutGroup,
} from './shortcut-catalog.ts';
export {
  defineTheme,
  OPTIONAL_THEME_COLOR_NAMES,
  THEME_COLOR_NAMES,
  THEME_KINDS,
  THEME_SHADOW_NAMES,
  type ThemeColorName,
  type ThemeColors,
  type ThemeColorsInput,
  type ThemeDefinition,
  type ThemeKind,
  type ThemeRegistry,
  type ThemeShadows,
} from './theme.ts';
export { assertTypeId } from './type-id.ts';
export {
  compareVersions,
  coreVersionOf,
  formatVersion,
  fullVersionOf,
  isChannelAheadOf,
  isCoreVersion,
  isFullVersion,
  isReleaseChannel,
  parseVersion,
  RELEASE_CHANNELS,
  releaseChannelOfBranch,
  type ReleaseChannel,
  type Version,
} from './version.ts';

export { diagnosticsOf } from './diagnostics.ts';
export { isStillOffered, type UpdateTarget } from './app-update-target.ts';
export { clipboardFailureOf, type Clipboard, type ClipboardErrorCode } from './clipboard.ts';
export {
  APP_UPDATE_NOT_CONNECTED,
  appearanceContract,
  clientAppUpdateContract,
  clientConfigContract,
  hostsContract,
  PLUGIN_MARKET_NOT_CONNECTED,
  pluginMarketContract,
  safeModeContract,
  type AppearanceApi,
  type AppUpdateApi,
  type AppUpdateDesktopActions,
  type AppUpdateSignal,
  type AppUpdateView,
  type HostOverview,
  type HostsApi,
  type InstallRefusal,
  type PluginMarketApi,
  type SafeModeApi,
  type SafeModeOpenReason,
  type PluginMarketMethod,
  type PluginMarketView,
  type PluginSettingsTabs,
} from './shell-facades.ts';
