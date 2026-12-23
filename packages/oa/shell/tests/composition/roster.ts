export const disabled = [
  'ui-layout', 'ui-sidebar', 'ui-session-panel', 'ui-jobs', 'ui-sidebar-terminal', 'ui-sidebar-browser', 'ui-plugin-manager',
  'client-ui-plugin-recommendations', 'entry-customization',
]
export const additions = [
  'hosts', 'shell', 'canvas', 'settings', 'component-browser', 'component-chat', 'component-chat-tree', 'component-editor', 'component-files', 'file-picker', 'component-terminal', 'chat-agent-sessions', 'chat-content-embedded', 'chat-cards', 'dsh-open-bridge', 'search', 'notices',
].map(name => ({ id: 'oa-' + name, name: '@openatelier/' + name }))
/** Added to the Host only, so no page loads them. */
export const hostAdditions = [
  'agent-directory', 'agent-delegation', 'agent-directory-builtin', 'paseo-runtime', 'agent-directory-paseo', 'agent-claude', 'agent-codex',
].map(name => ({ id: 'oa-' + name, name: '@openatelier/' + name }))
export const required = [
  ...['client-modules', 'api-session-controller', 'client-ui-renderer', 'client-ui-session',
    'client-ui-session-status', 'client-ui-chat'].map(name => '@deepseek-ai/dsh-' + name),
  ...additions.map(row => row.name),
]
