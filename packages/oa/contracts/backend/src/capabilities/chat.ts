import { apiIds, chatApis, type DirectApi } from '@openatelier/contracts-plugin'

function direct<const A extends DirectApi, const P extends { max: number; options?: number }>(api: A, positions: P) {
  const kind = api.type === 'call' ? 'pass' : 'watch'
  return { id: api.id as A['id'], kind: kind as A['type'] extends 'call' ? 'pass' : 'watch', method: api.method as A['method'],
    api, ...positions }
}

export const chat = {
  bootstrap: { id: apiIds.bootstrap, kind: 'own', api: chatApis.bootstrap },
  list: direct(chatApis.list, { max: 1, options: 0 }),
  history: direct(chatApis.history, { max: 1, options: 0 }),
  get: direct(chatApis.get, { max: 1, options: 0 }),
  watchCreation: { id: chatApis.watchCreation.id, kind: 'watch', api: chatApis.watchCreation },
  create: direct(chatApis.create, { max: 1, options: 0 }),
  send: direct(chatApis.send, { max: 3, options: 2 }),
  cancel: direct(chatApis.cancel, { max: 1 }),
  fetch: direct(chatApis.fetch, { max: 2, options: 1 }),
  watch: direct(chatApis.watch, { max: 2, options: 1 }),
  respond: direct(chatApis.respond, { max: 3 }),
  watchAgents: direct(chatApis.watchAgents, { max: 1, options: 0 }),
  restore: direct(chatApis.restore, { max: 1 }),
  providers: direct(chatApis.providers, { max: 1, options: 0 }),
  refreshProviders: direct(chatApis.refreshProviders, { max: 1, options: 0 }),
  providerControls: direct(chatApis.providerControls, { max: 2, options: 1 }),
  workspaces: direct(chatApis.workspaces, { max: 1, options: 0 }),
  createWorkspace: direct(chatApis.createWorkspace, { max: 1, options: 0 }),
  setMode: direct(chatApis.setMode, { max: 3, options: 2 }),
  setModel: direct(chatApis.setModel, { max: 3, options: 2 }),
  setThinking: direct(chatApis.setThinking, { max: 3, options: 2 }),
  setOptions: direct(chatApis.setOptions, { max: 3, options: 2 }),
  watchQueue: { ...direct(chatApis.watchQueue, { max: 1 }), kind: 'store' },
  retryQueue: { ...direct(chatApis.retryQueue, { max: 1 }), act: 'retry' },
  withdrawQueued: direct(chatApis.withdrawQueued, { max: 3, options: 2 }),
  promoteQueued: direct(chatApis.promoteQueued, { max: 4, options: 3 }),
  // Without an API only our own pages can call these. A plugin must not list the user's folders.
  suggestDirectories: { id: 'oa:directories.suggest', kind: 'pass', method: 'getDirectorySuggestions', max: 1, options: 0 },
  // Paseo's other events include its whole configuration, with the credentials of every provider.
  watchEvents: { id: 'oa:events.watch', kind: 'watch', method: 'observeEvents', max: 1, only: ['providers_snapshot_update'] },
} as const
