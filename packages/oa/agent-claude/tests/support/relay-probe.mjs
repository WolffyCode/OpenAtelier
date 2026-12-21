/** Host plugin of the relay test: one Session through the relay, written down as it ends. */
import { appendFileSync } from 'node:fs'

export const name = 'fixtureRelayProbe'
export const inject = ['oaAgentDirectory', 'oaHostSource']

const agentId = 'claude-code'

export function apply(ctx, { output, cwd, choice, prompt, expected }) {
  const { id: hostId } = ctx.oaHostSource.local()
  const { catalog, conversation } = ctx.oaAgentDirectory
  const lifetime = new AbortController()
  const { signal } = lifetime
  ctx.effect(() => () => { lifetime.abort() })
  const ready = async () => {
    for await (const frame of catalog.follow({ hostId }, signal)) {
      const entries = frame.kind === 'baseline' ? frame.entries : [frame.entry]
      const claude = entries.find(entry => entry?.id === agentId)
      if (claude?.availability === 'ready' && claude.login !== 'checking') return claude
    }
  }
  const run = async () => {
    const claude = await ready()
    const supplier = claude.suppliers.find(({ id }) => id === choice.supplierId)
    const { shown } = await catalog.trust({ hostId, agentId, cwd }, signal)
    await catalog.trustDirectory({ hostId, cwd, shown }, signal)
    const ref = await conversation.create({ operationId: crypto.randomUUID(), hostId, agentId, cwd, ...choice }, signal)
    const sent = await conversation.send(ref, { operationId: crypto.randomUUID(), prompt: [{ type: 'text', text: prompt }] }, signal)
    for await (const frame of conversation.follow(ref, undefined, signal)) {
      const rows = frame.kind === 'baseline' ? frame.page.rows : [frame.row]
      const texts = rows.filter(row => row?.item.update?.sessionUpdate === 'agent_message_chunk').map(row => row.item.update.content.text)
      const reply = texts.find(text => text.includes(expected))
      if (reply) return { supplier: supplier.status, sent: sent.status, reply }
    }
  }
  run().catch(error => ({ failure: String(error?.cause ?? error) }))
    .then((facts) => { appendFileSync(output, JSON.stringify(facts) + '\n') })
}
