import { apiIds } from '@openatelier/contracts-plugin'

/** Version exchanged in the first WebSocket message. */
export const protocol = 'oa:1'

/** The single source of method identifiers for callers, validators and implementations. */
export const methods = Object.freeze({
  bootstrap: apiIds.bootstrap,
  loadLayout: 'oa:layout.load',
  saveLayout: 'oa:layout.save',
  history: apiIds.history,
  create: 'oa:chat.create',
  get: 'oa:agents.get',
  send: 'oa:chat.send',
  cancel: 'oa:chat.cancel',
  fetch: 'oa:timeline.fetch',
  watch: 'oa:timeline.watch',
  respond: 'oa:permission.respond',
} as const)
