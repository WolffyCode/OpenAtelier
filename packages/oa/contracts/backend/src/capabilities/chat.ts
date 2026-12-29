import { apiIds } from '@openatelier/contracts-plugin'

export const chat = {
  bootstrap: { id: apiIds.bootstrap, kind: 'own' },
  list: { id: 'oa:agents.list', kind: 'pass', method: 'fetchAgents', max: 1, options: 0 },
  history: { id: apiIds.history, kind: 'pass', method: 'fetchAgentHistory', max: 1, options: 0 },
  get: { id: 'oa:agents.get', kind: 'pass', method: 'fetchAgent', max: 1, options: 0 },
  create: { id: 'oa:chat.create', kind: 'pass', method: 'createAgent', max: 1, options: 0 },
  send: { id: 'oa:chat.send', kind: 'pass', method: 'sendAgentMessage', max: 3, options: 2 },
  cancel: { id: 'oa:chat.cancel', kind: 'pass', method: 'cancelAgent', max: 1 },
  fetch: { id: 'oa:timeline.fetch', kind: 'pass', method: 'fetchAgentTimeline', max: 2, options: 1 },
  watch: { id: 'oa:timeline.watch', kind: 'watch', method: 'observeTimeline', max: 2, options: 1 },
  respond: { id: 'oa:permission.respond', kind: 'pass', method: 'respondToPermissionAndWait', max: 3 },
  providers: { id: 'oa:providers.snapshot', kind: 'pass', method: 'getProvidersSnapshot', max: 1, options: 0 },
} as const
