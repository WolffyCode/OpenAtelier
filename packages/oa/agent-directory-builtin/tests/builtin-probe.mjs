/** Test-only service contribution inside the isolated Desktop Host. */
import * as directory from 'directory-entry'
import * as builtin from 'builtin-entry'
import { LlmAdapter } from 'llm-entry'

export function apply(ctx) {
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact', path: '/builtin-probe',
    async handler(_request, response) {
      try {
        response.end(JSON.stringify(await exercise(ctx)))
      } catch (error) {
        response.statusCode = 500
        response.end(String(error?.stack ?? error) + ' ' + String(error?.cause))
      }
    },
  }))
}

async function exercise(ctx) {
  const hostId = 'private-test-host'
  const signal = AbortSignal.timeout(15000)
  const cwd = process.env.OA_TEST_ROOT
  let calls = 0
  class OfflineAdapter extends LlmAdapter {
    listModels(provider) { return Promise.resolve([{ provider, id: 'offline', name: 'Offline' }]) }
    resolveModel(provider, model) { return Promise.resolve({ provider, id: model, name: model }) }
    stream() { calls++; throw new Error('Unexpected model request') }
  }
  ctx.get('llm').registerAdapter(['fixture-route'], new OfflineAdapter())
  ctx.provide('oaHostSource', { local: () => ({ id: hostId, name: 'test', isLocal: true, online: true }) })
  await ctx.plugin(directory, { agents: [{ id: 'builtin:deepseek', label: 'DeepSeek', enabled: true }] })
  await ctx.plugin(builtin)
  const { catalog, index, conversation, claim } = ctx.get('oaAgentDirectory')
  const [agent] = await catalog.list({ hostId, cwd }, signal)
  const supplierId = 'fixture-route'
  const modelId = agent.suppliers.find(supplier => supplier.id === supplierId).models[0].id
  const modeId = agent.modes.find(mode => mode.id !== agent.defaults.modeId)?.id ?? agent.defaults.modeId
  const input = { agentId: agent.id, hostId, cwd, supplierId, modelId, modeId }
  const ref = await conversation.create({ ...input, operationId: 'first' }, signal)
  const second = await conversation.create({ ...input, operationId: 'second' }, signal)
  const inspect = async () => (await index.list({ hostId, cwd }, signal)).find(row => row.ref.id === ref.id)
  const selected = await inspect()
  const raw = await ctx.get('sessionController').list({}, signal)
  await index.rename(ref, 'Chosen', signal)
  const renamed = await inspect()
  const status = ctx.get('sessionStatus')
  await status.mark(ref.id, { type: 'unread' })
  const unread = await inspect()
  await index.markRead(ref, signal)
  const read = await inspect()
  await index.archive(ref, signal)
  const archived = await inspect()
  await index.unarchive(ref, signal)
  const restored = await inspect()
  const unsupported = []
  for (const call of [
    () => conversation.follow(ref, undefined, signal)[Symbol.asyncIterator]().next(),
    () => conversation.send(ref, { operationId: 'no-send', prompt: [{ type: 'text', text: 'never' }] }, signal),
    () => conversation.respond(ref, 'missing', { kind: 'permission', optionId: 'once' }, signal),
    () => conversation.cancel(ref, signal),
  ]) {
    try { await call() } catch (error) { unsupported.push(error.code) }
  }
  return {
    reading: unread.unread && !read.unread, distinct: second.id !== ref.id,
    blank: raw.items.filter(row => [ref.id, second.id].includes(row.sessionId) && row.blank).length === 2,
    selected: selected.supplierId === supplierId && selected.modelId === modelId && selected.modeId === modeId,
    renamed: renamed.title === 'Chosen', archived: archived.archived, restored: !restored.archived,
    claim: await claim.resolve(ref, signal), unsupported, calls,
  }
}
