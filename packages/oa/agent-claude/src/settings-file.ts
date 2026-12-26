/**
 * How a connection is told to Claude Code in its own settings: the variables that stand for its fields, and the keys its
 * settings file knows. Without any dependency, so that the interface reads a settings file the same way.
 * @module @openatelier/agent-claude/settings-file
 */

/** The models Claude Code takes where it, or the model, names one by its family. */
export interface ModelAliases {
  /** In place of the newest Opus. */
  opus?: string
  /** In place of the newest Sonnet. */
  sonnet?: string
  /** In place of the newest Fable. */
  fable?: string
  /** In place of the newest Haiku. */
  haiku?: string
  /** For every subagent, whatever its definition or the model asks for. The Session's own model when absent. */
  subagent?: string
}

/** Where the address of an endpoint goes. */
export const addressVariable = 'ANTHROPIC_BASE_URL'
/** The variables a key can go in, the usual one first: some endpoints only take the other. */
export const keyVariables = ['ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_API_KEY'] as const
/** One of {@link keyVariables}. */
export type KeyVariable = typeof keyVariables[number]
/** Where the model goes that is used when none is named. */
export const modelVariable = 'ANTHROPIC_MODEL'
/** Tells Claude Code how much a model it does not know holds. It has numbers of its own for `claude-` models. */
export const windowVariable = 'CLAUDE_CODE_MAX_CONTEXT_TOKENS'
/** Where Claude Code is told its configuration directory. */
export const directoryVariable = 'CLAUDE_CONFIG_DIR'
/** Where the model for each family goes. */
export const aliasVariables: Readonly<Record<keyof ModelAliases, string>> = {
  opus: 'ANTHROPIC_DEFAULT_OPUS_MODEL', sonnet: 'ANTHROPIC_DEFAULT_SONNET_MODEL', fable: 'ANTHROPIC_DEFAULT_FABLE_MODEL',
  haiku: 'ANTHROPIC_DEFAULT_HAIKU_MODEL', subagent: 'CLAUDE_CODE_SUBAGENT_MODEL',
}
/** The families Claude Code names on its own, for a subagent or a small task. */
export const families = ['opus', 'sonnet', 'fable', 'haiku'] as const

/** What the models of an endpoint by family are settled from. */
export interface FamilySource {
  readonly aliases?: ModelAliases | undefined
  /** The model for every family neither `aliases` names nor one of the models is of. */
  readonly fallbackModel?: string | undefined
  readonly models: readonly { readonly id: string }[]
}

/** An endpoint may not know Anthropic's names, so every family gets a model it has.
 * @param source What the user wrote of the endpoint.
 * @returns The models by family.
 */
export function familyModels(source: FamilySource): ModelAliases {
  const { aliases = {}, fallbackModel, models } = source
  const substitute = fallbackModel ?? models[0]?.id
  const found = families.flatMap((family) => {
    const model = aliases[family] ?? models.find(({ id }) => id.startsWith('claude-') && id.includes(family))?.id ?? substitute
    return model === undefined ? [] : [[family, model] as const]
  })
  return { ...aliases, ...Object.fromEntries(found) }
}

/** Claude Code has numbers of its own for Anthropic's models.
 * @param modelId A model.
 * @returns Whether Claude Code goes by the number it is told of how much the model holds.
 */
export function takesWindow(modelId: string): boolean {
  return !modelId.startsWith('claude-')
}

/** The entry of `permissions` the mode of a conversation decides, whatever the settings say. */
export const modePermission = 'defaultMode'

/** What a settings file may have at its top (@anthropic-ai/claude-agent-sdk 0.3.354, sdk.d.ts `Settings`). */
export const settingsKeys: ReadonlySet<string> = new Set([
  '$schema', 'apiKeyHelper', 'customHeadersHelper', 'proxyAuthHelper', 'awsCredentialExport', 'awsAuthRefresh',
  'gcpAuthRefresh', 'processWrapper', 'policyHelper', 'fileSuggestion', 'respectGitignore', 'cleanupPeriodDays',
  'desktopSessionCleanupPeriodDays', 'syncClaudeAiSkills', 'syncClaudeAiPlugins', 'skillListingMaxDescChars',
  'skillListingBudgetFraction', 'wslInheritsWindowsSettings', 'env', 'attribution', 'attributionProject',
  'attributionProjectPolicy', 'includeCoAuthoredBy', 'includeGitInstructions', 'permissions', 'model', 'fallbackModel',
  'availableModels', 'enforceAvailableModels', 'availableModelsMatch', 'deniedModels', 'modelOverrides', 'modelPicker',
  'modelPricing', 'enableAllProjectMcpServers', 'enabledMcpjsonServers', 'disabledMcpjsonServers',
  'disableClaudeAiConnectors', 'skillOverrides', 'disableBundledSkills', 'managedMcpServers', 'allowedMcpServers',
  'deniedMcpServers', 'hooks', 'worktree', 'disableAllHooks', 'disableReplyCheck', 'disableAgentView',
  'disableRemoteControl', 'disableWorkflows', 'disableArtifact', 'enableArtifact', 'enableWorkflows',
  'workflowSizeGuideline', 'workflowKeywordTriggerEnabled', 'disableSkillShellExecution',
  'disableWindowsBashCommandSplit', 'defaultShell', 'bashEditDiffEnabled', 'bashOutputMaxChars', 'taskOutputMaxChars',
  'respondToBashCommands', 'allowManagedHooksOnly', 'allowedHttpHookUrls', 'httpHookAllowedEnvVars',
  'allowManagedPermissionRulesOnly', 'allowManagedMcpServersOnly', 'desktopMcpServersListScope', 'allowAllClaudeAiMcps',
  'allowClaudeInChromeWithManagedMcp', 'strictPluginOnlyCustomization', 'statusLine', 'prUrlTemplate',
  'footerLinksRegexes', 'subagentStatusLine', 'enabledPlugins', 'prependPlugins', 'appendPlugins',
  'extraKnownMarketplaces', 'additionalMarketplaces', 'strictKnownMarketplaces', 'allowedMarketplaces',
  'blockedMarketplaces', 'disableCommandPluginSources', 'disableSideloadFlags', 'pluginSuggestionMarketplaces',
  'pluginRedirects', 'forceLoginMethod', 'forceLoginGatewayUrl', 'gatewayInternalNetworks', 'inferenceIdpOidc',
  'parentSettingsBehavior', 'managedSourcesBehavior', 'forceLoginOrgUUID', 'allowNestedModelAccessUnderForceLogin',
  'allowedProviders', 'forceRemoteSettingsRefresh', 'otelHeadersHelper', 'outputStyle', 'viewMode', 'language',
  'skipWebFetchPreflight', 'sandbox', 'feedbackSurveyRate', 'feedbackDrafts', 'spinnerTipsEnabled', 'spinnerVerbs',
  'spinnerTipsOverride', 'syntaxHighlightingDisabled', 'maxProseWidth', 'spellcheck', 'terminalTitleFromRename',
  'promptCacheTtl', 'subagentPromptCacheTtl', 'alwaysThinkingEnabled', 'effortLevel', 'lockedEffortLevel',
  'maxEffortLevel', 'modelSettings', 'ultracode', 'autoCompactWindow', 'advisorModel', 'fastMode',
  'fastModePerSessionOptIn', 'promptSuggestionEnabled', 'emojiCompletionEnabled', 'showClearContextOnPlanAccept',
  'askUserQuestionTimeout', 'dialogExpiry', 'agent', 'companyAnnouncements', 'pluginConfigs', 'remote',
  'autoUpdatesChannel', 'minimumVersion', 'requiredMinimumVersion', 'requiredMaximumVersion', 'downloadsMirrorUrl',
  'plansDirectory', 'tui', 'voice', 'channelsEnabled', 'allowedChannelPlugins', 'prefersReducedMotion', 'timeFormat',
  'timeZone', 'autoMemoryEnabled', 'autoMemoryDirectory', 'autoDreamEnabled', 'showThinkingSummaries',
  'skipDangerousModePermissionPrompt', 'disableAutoMode', 'sshConfigs', 'sshHostCommands', 'claudeMd',
  'claudeMdExcludes', 'pluginTrustMessage', 'theme', 'editorMode', 'keybindingFlavor', 'vimInsertModeRemaps', 'verbose',
  'preferredNotifChannel', 'autoCompactEnabled', 'precomputeCompactionEnabled', 'idleCompaction', 'switchModelsOnFlag',
  'autoContinueAtUsageLimit', 'autoScrollEnabled', 'wheelScrollAccelerationEnabled', 'fileCheckpointingEnabled',
  'showTurnDuration', 'showMessageTimestamps', 'terminalProgressBarEnabled', 'todoFeatureEnabled', 'teammateMode',
  'remoteControlAtStartup', 'isolatePeerMachines', 'daemonColdStart', 'crossSessionInbound', 'autoUploadSessions',
  'inputNeededNotifEnabled', 'agentPushNotifEnabled', 'skipAutoPermissionPrompt', 'useAutoModeDuringPlan', 'autoMode',
  'disableDeepLinkRegistration', 'voiceEnabled', 'defaultView',
])
