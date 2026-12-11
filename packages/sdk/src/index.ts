export { configPaths, defineConfig, type ConfigDefinition } from '@openatelier/config';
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
  CHAT_DATA_VERSION,
  chatItemSubject,
  COMPOSER_SLOTS,
  defineChatRenderer,
  defineComposerControl,
  pendingRequestSubject,
  type ChatRenderScope,
  type ChatRenderScopeOptions,
  type ChatRenderSubject,
  type ChatRendererDefinition,
  type ChatRendererMatch,
  type ChatRendererRegistry,
  type ChatRendererSpec,
  type ChatSessionInfo,
  type ComposerControlDefinition,
  type ComposerControlSpec,
  type ComposerSlot,
} from './chat-renderers.ts';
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
export {
  BUNDLED_PLUGIN_ROLES,
  BUNDLED_PLUGINS_FORMAT,
  BUNDLED_UPDATE_MODES,
  bundledPluginsSchema,
  type BundledPlugin,
  type BundledPlugins,
} from './bundled-plugins.ts';
export { createCancellation, type Cancellation } from './cancellation.ts';
export { assertConfigAccess } from './config-access.ts';
export {
  appearanceConfig,
  generalConfig,
  isPluginDisabledIn,
  keybindingsConfig,
  keyboardSettingsOf,
  modelProvidersOf,
  modelsConfig,
  pluginsConfig,
  STARTUP_CANVASES,
  type AppearanceValues,
  type ModelProvider,
  type ModelProviders,
  type StartupCanvas,
} from './config-categories.ts';
export type { ConfigStore } from './config.ts';
export { AGENT_SCENE } from './conversations.ts';
export type {
  AgentListLease,
  AgentListOptions,
  AgentListView,
  Conversation,
  ConversationDraft,
  ConversationItem,
  ConversationKey,
  ConversationLease,
  ConversationPhase,
  ConversationSync,
  ConversationWindow,
  LocalUserMessage,
  NewDraftInput,
  RewindTarget,
  SendResult,
  SharedConversations,
  SubagentTimeline,
  SubagentTimelineLease,
} from './conversations.ts';
export {
  pickOptionsSchema,
  pickResultSchema,
  type FilePicker,
  type FilePickerService,
  type PickMode,
  type PickOptions,
  type PickResult,
} from './file-picker.ts';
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
} from './hosts.ts';
export type { BrandedId, CanvasId, CardId, TabId } from './ids.ts';
export {
  defineMessages,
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
export {
  defineOverlay,
  type OverlayDefinition,
  type OverlayService,
  type OverlaySpec,
} from './overlays.ts';
export type { PlatformCapabilities } from './platform.ts';
export type { InstalledPlugin, InstalledPlugins } from './installed-plugins.ts';
export {
  isPluginDiagnosticCode,
  isPluginRole,
  isPluginServiceName,
  isPluginState,
  isStoppedByHost,
  PLUGIN_API_LEVEL,
  PLUGIN_API_MIN_LEVEL,
  PLUGIN_DIAGNOSTIC_CODES,
  PLUGIN_MAX_FAILURES,
  PLUGIN_ROLES,
  PLUGIN_SERVICES,
  PLUGIN_API_LEVELS,
  PLUGIN_STATES,
  type AppInfo,
  type PluginDiagnostic,
  type PluginDiagnosticCode,
  type PluginRole,
  type PluginCaller,
  type PluginSelf,
  type PluginServiceInfo,
  type PluginServiceName,
  type PluginSide,
  type PluginState,
} from './plugin-api.ts';
export {
  defineExtensionPoint,
  type EntryOf,
  type ExtensionItem,
  type ExtensionPointContract,
  type ExtensionPointReader,
  type RuntimeOf,
} from './extensions.ts';
export { isPluginLinkUsable, pluginLinkOf, type PluginLink } from './plugin-link.ts';
export { type SecretListing, type SecretRef, type SecretsApi } from './secrets.ts';
export {
  apiCompatibilityOf,
  CONTRIBUTION_KINDS,
  contributionIdsOf,
  CUSTOM_FIELD_PREFIX,
  DECLARED_CONTRIBUTION_KINDS,
  isReservedPluginId,
  MAX_PLUGIN_CATEGORIES,
  PLUGIN_CATEGORIES,
  PLUGIN_MANIFEST_FORMAT,
  pluginManifestJsonSchema,
  readPluginManifest,
  RESERVED_MANIFEST_FIELDS,
  RESERVED_PLUGIN_NAMESPACE,
  type ContributionItem,
  type ContributionKind,
  type ContributionKindName,
  type ManifestReading,
  type PluginCategory,
  type PluginContributions,
  type PluginManifest,
} from './plugin-manifest.ts';
export {
  effectiveKeys,
  formatShortcut,
  hasCommandModifier,
  isTextEditingKey,
  isTextEditingShortcut,
  matchesShortcut,
  resolveKeyPress,
  resolveShortcut,
  SHELL_SHORTCUT_OWNER,
  SHELL_SHORTCUTS,
  shortcutIdOf,
  shortcutOf,
  type KeyboardPlatform,
  type KeyboardSettings,
  type KeyPress,
  type KeyPressContext,
  type KeyResolution,
  type ShellShortcut,
  type ShortcutBinding,
  type ShortcutLayer,
  type ShortcutOverrides,
  type ShortcutScope,
} from './shortcut.ts';
export {
  HOST_STOP_TIMEOUT_MS,
  type CallContext,
  type MethodImplementation,
  type ProvidedService,
  type RemoteService,
  type ServiceImplementation,
  type SourcePosition,
  type TopicImplementation,
  type TopicOpening,
  type TopicSink,
  type TopicSubscription,
} from './remote.ts';
export { shortPathOf, type PathBases } from './short-path.ts';
export { APP_SHARED_MODULES, SHARED_MODULES, type SharedModuleName } from './shared-modules.ts';
export {
  checkEntryName,
  copyName,
  spareName,
  stemLength,
  type EntryNameCheck,
  type Naming,
} from './file-names.ts';
export {
  pasteModeOf,
  pasteStepOf,
  type ClipboardMode,
  type FileItem,
  type PasteMode,
  type PasteStep,
  type PasteTarget,
} from './file-paste.ts';
export { relativeTimeOf, type RelativeTime } from './relative-time.ts';
export type { CardTypeRegistry, ComponentRegistry } from './registries.ts';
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
export {
  defineSettingsTab,
  SETTINGS_CARD_WIDTHS,
  type SettingsCardWidth,
  type SettingsColumnSpec,
  type SettingsDestination,
  type SettingsSearchItem,
  type SettingsService,
  type SettingsStep,
  type SettingsTabDefinition,
  type SettingsTabRegistry,
} from './settings.ts';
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

export { clipboardFailureOf, type Clipboard, type ClipboardErrorCode } from './clipboard.ts';
