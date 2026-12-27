/** The interface table: every call of Paseo's that the backend carries, under our name for it. */
import type { BackendRow } from './table.ts'

/** Our names go by `<group>.<call>`. A row that is not here cannot be called. */
export const backendRows = {
  'chat.create': { kind: 'pass', method: 'createAgent', hooks: ['beforeCreate', 'beforeSend'] },
  'chat.send': { kind: 'pass', method: 'sendAgentMessage', hooks: ['beforeSend'] },
  'chat.switchProvider': { kind: 'pass', method: 'switchAgentProvider', hooks: ['beforeCreate', 'beforeSend'] },
  'chat.cancel': { kind: 'pass', method: 'cancelAgent' },
  'chat.rewind': { kind: 'pass', method: 'rewindAgent' },
  'chat.forkContext': { kind: 'pass', method: 'buildAgentForkContext' },
  'chat.reload': { kind: 'pass', method: 'refreshAgent' },
  'chat.import': { kind: 'pass', method: 'importAgent' },
  'chat.importable': { kind: 'pass', method: 'fetchRecentProviderSessions' },
  'chat.commands': { kind: 'pass', method: 'listCommands' },
  'chat.upload': { kind: 'adapt', methods: ['uploadFile'], reasons: ['carrier'] },

  'agents.watch': { kind: 'watch', method: 'observeAgents' },
  'agents.list': { kind: 'pass', method: 'fetchAgents' },
  'agents.get': { kind: 'pass', method: 'fetchAgent' },
  'agents.history': { kind: 'pass', method: 'fetchAgentHistory' },
  'agents.update': { kind: 'pass', method: 'updateAgent' },
  'agents.archive': { kind: 'pass', method: 'archiveAgent' },
  'agents.unarchive': { kind: 'pass', method: 'unarchiveAgent' },
  'agents.detach': { kind: 'pass', method: 'detachAgent' },
  'agents.delete': { kind: 'pass', method: 'deleteAgent' },
  'agents.markRead': { kind: 'pass', method: 'clearAgentAttention' },
  'agents.setMetadata': { kind: 'pass', method: 'setAgentMetadata' },

  'timeline.watch': { kind: 'watch', method: 'observeTimeline' },
  'timeline.fetch': { kind: 'pass', method: 'fetchAgentTimeline' },
  'timeline.search': { kind: 'pass', method: 'searchAgentTimeline' },
  'timeline.prompts': { kind: 'pass', method: 'listAgentTimelinePrompts' },

  'queue.watch': { kind: 'adapt', methods: ['agentQueue'], reasons: ['carrier'], isStream: true },
  'queue.withdraw': { kind: 'pass', method: 'withdrawAgentQueueItem' },
  'queue.promote': { kind: 'pass', method: 'promoteAgentQueueItem' },

  'permission.respond': { kind: 'pass', method: 'respondToPermissionAndWait' },

  'tasks.subagents': { kind: 'pass', method: 'listProviderSubagents' },
  'tasks.archiveSubagents': { kind: 'pass', method: 'archiveProviderSubagents' },
  'tasks.subagentTimeline': { kind: 'pass', method: 'fetchProviderSubagentTimeline' },
  'tasks.background': { kind: 'pass', method: 'listAgentBackgroundWork' },
  'tasks.stopBackground': { kind: 'pass', method: 'stopAgentBackgroundWork' },

  'events.watch': { kind: 'adapt', methods: ['observeEvents'], reasons: ['secret'], isStream: true },

  'settings.mode': { kind: 'pass', method: 'setAgentMode' },
  'settings.model': { kind: 'pass', method: 'setAgentModel' },
  'settings.thinking': { kind: 'pass', method: 'setAgentThinkingOption' },
  'settings.options': { kind: 'pass', method: 'setAgentOptions' },
  'settings.apply': { kind: 'pass', method: 'applyAgentConfig' },

  'providers.snapshot': { kind: 'pass', method: 'getProvidersSnapshot' },
  'providers.refresh': { kind: 'pass', method: 'refreshProvidersSnapshot' },
  'providers.controls': { kind: 'pass', method: 'listProviderControls' },
  'providers.save': {
    kind: 'adapt', methods: ['getDaemonConfig', 'patchDaemonConfig', 'reloadDaemonConfig'], reasons: ['two-step', 'secret'],
  },
  'providers.remove': { kind: 'adapt', methods: ['getDaemonConfig', 'patchDaemonConfig'], reasons: ['secret'] },
  'providers.diagnose': { kind: 'pass', method: 'getProviderDiagnostic' },
  'providers.installation': { kind: 'pass', method: 'inspectProviderInstallation' },
  'providers.checkUpdate': { kind: 'pass', method: 'checkProviderUpdates' },
  'providers.update': { kind: 'pass', method: 'updateProvider' },
  'providers.watchUpdate': { kind: 'watch', method: 'observeProviderUpdates' },

  'config.get': { kind: 'adapt', methods: ['getDaemonConfig'], reasons: ['secret'] },
  'config.patch': { kind: 'adapt', methods: ['patchDaemonConfig'], reasons: ['secret'] },

  'skills.status': { kind: 'pass', method: 'getAgentSkillsStatus' },
  'skills.select': { kind: 'pass', method: 'saveAgentSkillsSelection' },
  'skills.reconcile': { kind: 'pass', method: 'reconcileAgentSkills' },
  'skills.uninstall': { kind: 'pass', method: 'uninstallAgentSkills' },

  'schedule.create': { kind: 'pass', method: 'scheduleCreate' },
  'schedule.list': { kind: 'pass', method: 'scheduleList' },
  'schedule.get': { kind: 'pass', method: 'scheduleInspect' },
  'schedule.logs': { kind: 'pass', method: 'scheduleLogs' },
  'schedule.update': { kind: 'pass', method: 'scheduleUpdate' },
  'schedule.pause': { kind: 'pass', method: 'schedulePause' },
  'schedule.resume': { kind: 'pass', method: 'scheduleResume' },
  'schedule.runNow': { kind: 'pass', method: 'scheduleRunOnce' },
  'schedule.delete': { kind: 'pass', method: 'scheduleDelete' },

  'workspace.create': { kind: 'pass', method: 'createWorkspace', hooks: ['beforeCreate', 'beforeSend'] },
  'workspace.markRead': { kind: 'pass', method: 'clearWorkspaceAttention' },
  'workspace.markUnread': { kind: 'pass', method: 'markWorkspaceUnread' },
  'workspace.watch': { kind: 'watch', method: 'observeWorkspaces' },
  'workspace.setup': { kind: 'watch', method: 'observeWorkspaceSetup' },
  'workspace.runSetup': { kind: 'pass', method: 'runWorkspaceSetup' },
  'workspace.archive': { kind: 'pass', method: 'archiveWorkspace' },
  'workspace.checkArchive': { kind: 'pass', method: 'inspectWorkspaceArchive' },
  'workspace.archived': { kind: 'pass', method: 'listArchivedWorkspaces' },
  'workspace.checkRestore': { kind: 'pass', method: 'inspectWorkspaceRecovery' },
  'workspace.restore': { kind: 'pass', method: 'restoreWorkspace' },
  'workspace.branches': { kind: 'pass', method: 'getBranchSuggestions' },
  'workspace.diff': { kind: 'pass', method: 'getCheckoutDiff' },
  'workspace.status': { kind: 'pass', method: 'getCheckoutStatus' },

  'project.suggest': { kind: 'pass', method: 'listProjectSuggestions' },
  'project.add': { kind: 'pass', method: 'addProject' },

  'forge.search': { kind: 'pass', method: 'searchForge' },
  'forge.changeRequest': { kind: 'pass', method: 'checkoutPrStatus' },
  'forge.timeline': { kind: 'pass', method: 'pullRequestTimeline' },
  'forge.checkDetails': { kind: 'pass', method: 'checkoutForgeGetCheckDetails' },

  'files.suggest': { kind: 'pass', method: 'getDirectorySuggestions' },
  'files.read': { kind: 'adapt', methods: ['readFile'], reasons: ['carrier', 'secret'] },
} as const satisfies Record<string, BackendRow>
