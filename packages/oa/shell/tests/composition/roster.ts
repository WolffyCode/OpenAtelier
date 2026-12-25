export const disabled = [
  'ui-layout', 'ui-sidebar', 'ui-session-panel', 'ui-jobs', 'ui-sidebar-terminal', 'ui-sidebar-browser', 'ui-plugin-manager',
  'client-ui-plugin-recommendations', 'entry-customization', 'ui-shortcuts',
]
/** What only the agent of DSH's own uses, which no conversation goes to. */
export const disabledForAgent = ['schedule', 'ui-schedule', 'session-reference']
export const additions = [
  'hosts', 'shell', 'canvas', 'settings', 'settings-models', 'settings-roles', 'settings-usage', 'settings-general', 'settings-appearance', 'settings-shortcuts', 'settings-host', 'settings-about', 'component-browser', 'component-chat', 'component-chat-tree', 'component-editor', 'component-files', 'file-picker', 'component-terminal', 'chat-agent-sessions', 'chat-content-embedded', 'chat-cards', 'dsh-open-bridge', 'search', 'notices', 'plugin-market', 'agent-market',
].map(name => ({ id: 'oa-' + name, name: '@openatelier/' + name }))
/** Added to the Host only, so no page loads them. */
export const hostAdditions = [
  ...['agent-directory', 'agent-delegation', 'paseo-runtime', 'agent-directory-paseo', 'agent-claude', 'agent-codex', 'change-requests', 'power']
    .map(name => ({ id: 'oa-' + name, name: '@openatelier/' + name })),
  { id: 'oa-agent-reclaude', name: '@openatelier/agent-claude/reclaude' },
  { id: 'oa-forge', name: '@deepseek-ai/dsh-experimental-forge' },
  { id: 'oa-forge-github', name: '@deepseek-ai/dsh-experimental-forge-github' },
  { id: 'oa-forge-gitlab', name: '@deepseek-ai/dsh-forge-gitlab' },
]
export const required = [
  ...['client-modules', 'api-session-controller', 'client-ui-renderer', 'client-ui-session',
    'client-ui-session-status', 'client-ui-chat'].map(name => '@deepseek-ai/dsh-' + name),
  ...additions.map(row => row.name),
]
