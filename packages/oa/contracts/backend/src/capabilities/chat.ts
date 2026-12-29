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
  create: direct(chatApis.create, { max: 1, options: 0 }),
  send: direct(chatApis.send, { max: 3, options: 2 }),
  cancel: direct(chatApis.cancel, { max: 1 }),
  fetch: direct(chatApis.fetch, { max: 2, options: 1 }),
  watch: direct(chatApis.watch, { max: 2, options: 1 }),
  respond: direct(chatApis.respond, { max: 3 }),
  providers: direct(chatApis.providers, { max: 1, options: 0 }),
} as const
