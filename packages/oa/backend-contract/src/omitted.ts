/** The methods of Paseo's client that no row carries, by why. A method in neither list fails a test. */
import type { PaseoMethod } from './table.ts'

/** Why a method is left out, with the methods. */
export interface Omission {
  readonly reason: string
  readonly methods: readonly PaseoMethod[]
}

/** Every method that no row carries. */
export const omittedMethods = [
  {
    reason: 'The connection and the start and stop of the paseo service belong to the backend alone.',
    methods: [
      'connect', 'close', 'ensureConnected', 'getConnectionState', 'subscribeConnectionStatus', 'getLastLivenessRttMs', 'ping',
      'measureLatency', 'getLastServerInfoMessage', 'setReconnectEnabled', 'getFrameCodecs', 'restartServer', 'shutdownServer', 'updateDaemon',
      'getDaemonStatus', 'collectDiagnostics', 'subscribe', 'subscribeRawMessages', 'on',
    ],
  },
  {
    reason: 'Several computers go by `@openatelier/hosts`, each with a backend of its own.',
    methods: [
      'requireConnectedHosts', 'listHosts', 'observeHosts', 'listConnectedClients', 'observeConnectedClients', 'addHost', 'updateHost',
      'removeHost', 'openHostRoute', 'openHostLink', 'acknowledgeHostLink', 'sendHostFrame', 'subscribeHostFrames', 'cancelHostRoute',
      'closeHostRoute', 'connectHub', 'updateHubPermissions', 'getHubStatus', 'disconnectHub', 'getDaemonPairingOffer', 'setTailscaleEnabled',
      'setDaemonPassword', 'createNetworkTunnelTicket', 'listTunnelProviders',
    ],
  },
  {
    reason: 'Another call brings the same.',
    methods: [
      'fetchWorkspaces', 'fetchWorkspace', 'findWorkspace', 'listAgentQueue', 'observeAgentBackgroundWork', 'onAgentAttentionRequired',
      'subscribeAgentTimeline', 'listProviderModels', 'listProviderModes', 'listProviderFeatures', 'listAvailableProviders', 'sendMessage',
      'setAgentFeature', 'respondToPermission', 'resumeAgent', 'waitForAgentUpsert', 'waitForFinish', 'searchGitHub',
      'checkoutGithubGetCheckDetails', 'supportsBackgroundWorkspaces', 'fetchWorkspaceSetupStatus', 'openProject',
      'importLegacyAgentSkillsSelection', 'sync', 'readSync',
    ],
  },
  {
    reason: 'The interface tells by itself which conversation is looked at, so Paseo is not told.',
    methods: ['sendHeartbeat'],
  },
  {
    reason: 'Nothing here receives notices on a telephone, shows a browser to an agent or lets another application in yet.',
    methods: [
      'registerPushToken', 'unregisterPushToken', 'registerBrowserHost', 'sendBrowserAutomationExecuteResponse', 'getMcpServerStatus',
      'observeMcpServerStatus', 'configureMcpServer', 'listMcpServerAccess', 'observeMcpServerAccess', 'createMcpServerToken',
      'revokeMcpServerCredential', 'decideMcpServerApproval', 'createMcpServerApprovalCode',
    ],
  },
  {
    reason: 'The interface has no place for it yet.',
    methods: [
      'listWorkspaceLabels', 'observeWorkspaceLabels', 'setWorkspaceLabel', 'updateWorkspaceLabel', 'deleteWorkspaceLabel',
      'inspectWorkspaceLabelDelete', 'listProjects', 'createProjectDirectory', 'searchGithubRepositories', 'cloneGithubProject',
      'startWorkspaceScript', 'listWorkspaceScripts', 'startWorkspaceScriptWithStatus', 'stopWorkspaceScript', 'openWorkspaceScriptTunnel',
      'closeWorkspaceScriptTunnel', 'renameProject', 'setProjectIcon', 'removeProject', 'requestProjectIcon',
      'getProjectIcon', 'readProjectConfig', 'writeProjectConfig', 'setWorkspaceMetadata', 'setWorkspaceTitle', 'setWorkspacePinned',
      'setWorkspaceBaseBranch', 'undoWorkspaceArchive', 'getPaseoWorktreeList', 'archivePaseoWorktree', 'createPaseoWorktree', 'validateBranch',
    ],
  },
  {
    reason: 'The Git panel and the change requests of the application do it.',
    methods: [
      'observeDiff', 'readDiff', 'observeCheckoutDiff', 'checkoutCommit', 'checkoutMerge', 'checkoutMergeFromBase', 'checkoutPull',
      'checkoutPush', 'checkoutRefresh', 'listCheckoutCommits', 'listCheckoutWorktrees', 'getCommitFileDiff', 'checkoutPrCreate',
      'checkoutPrMerge', 'checkoutForgeSetAutoMerge', 'checkoutGithubSetAutoMerge', 'checkoutSwitchBranch', 'renameBranch', 'stashSave',
      'stashPop', 'stashList', 'checkoutDiscardChanges',
    ],
  },
  {
    reason: 'The file tree and the editor of the canvas do it.',
    methods: [
      'listDirectory', 'readFileConditional', 'observeFile', 'subscribeFile', 'writeFile', 'createFileEntry', 'renameFileEntry',
      'duplicateFileEntry', 'deleteFileEntry', 'requestDownloadToken',
    ],
  },
  {
    reason: 'The canvas has terminals of its own.',
    methods: [
      'observeTerminals', 'listTerminals', 'createTerminal', 'renameTerminal', 'observeTerminal', 'subscribeTerminal', 'sendTerminalInput',
      'killTerminal', 'closeItems', 'captureTerminal', 'onTerminalStreamEvent', 'waitForTerminalStreamEvent',
    ],
  },
  {
    reason: 'There is no voice input or output.',
    methods: [
      'setVoiceMode', 'sendVoiceAudioChunk', 'startDictationStream', 'sendDictationStreamChunk', 'finishDictationStream',
      'cancelDictationStream', 'abortRequest', 'audioPlayed', 'listLocalSpeechModels', 'downloadLocalSpeechModel', 'deleteLocalSpeechModel',
    ],
  },
  {
    reason: 'What an account has left is not shown.',
    methods: ['listProviderUsage', 'listUsageReports'],
  },
  {
    reason: 'A plugin of Paseo runs only when the user approved it, and the backend alone uses it.',
    methods: [
      'appendAgentTimelineItem', 'getPluginCatalog', 'listPlugins', 'getPluginLogs', 'installDirectoryPlugin', 'installPluginSource',
      'getPluginSourceStatus', 'listPluginRegistry', 'getRegistryPlugin', 'previewPluginUpdates', 'applyPluginUpdates',
      'updatePluginSources', 'inspectDirectoryPlugin', 'reloadPlugin', 'enablePlugin', 'disablePlugin', 'setPluginRequired', 'removePlugin',
      'invokePluginRpc', 'observePluginRpc',
    ],
  },
] as const satisfies readonly Omission[]
