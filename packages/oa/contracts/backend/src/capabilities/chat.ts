import { apiIds } from '@openatelier/contracts-plugin'

function target(input: string | [string] | { agentId: string }) {
  if (typeof input === 'string') return input
  return Array.isArray(input) ? input[0] : input.agentId
}

export const chat = {
  bootstrap: { id: apiIds.bootstrap, kind: 'own' },
  history: { id: apiIds.history, kind: 'own' },
  create: { id: 'oa:chat.create', kind: 'own', target, write: true },
  get: { id: 'oa:agents.get', kind: 'own', target },
  send: { id: 'oa:chat.send', kind: 'own', target, write: true },
  cancel: { id: 'oa:chat.cancel', kind: 'own', target, write: true },
  fetch: { id: 'oa:timeline.fetch', kind: 'own', target },
  watch: { id: 'oa:timeline.watch', kind: 'watch', target },
  respond: { id: 'oa:permission.respond', kind: 'own', target, write: true },
} as const
