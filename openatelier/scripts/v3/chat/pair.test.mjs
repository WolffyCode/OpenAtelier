import assert from 'node:assert/strict'
import { test } from 'node:test'
import { writeFileSync } from 'node:fs'
import { browserPages } from '../../../../packages/oa/frontend/browser-test/lib/index.js'
import { pair } from './pair.mjs'
import { requests, tools } from './samples.mjs'
import { same } from './compare.mjs'
import { overhead, visible } from './timing.mjs'

const open = browserPages()
const prompt = '核对第一批缓存'
const answer = '检查完成'
const next = '核对第二批缓存'
const done = '第二批通过'
for (const family of ['codex', 'claude']) test(family + ' 对照原生客户端和真页面的创建、续发、批准与订阅', { timeout: 60000 }, async t => {
  const { page, errors } = await open()
  t.after(() => page.close())
  // The Codex inventory coalesces changes while a read is pending. Separate command start, completion and
  // turn completion in both scripts, so the comparison still checks every request, including inventory reads.
  const actions = tools(family).flatMap(step => step.item?.type === 'commandExecution'
    ? [{ ...step, ms: 200 }, { type: 'wait', ms: 200 }] : [step])
  const script = { turns: [{ prompt, steps: [
    { type: 'thinking', text: '检查有效期' }, { type: 'text', chunks: ['检查', '完成'] },
  ] }, { prompt: next, steps: [
    { type: 'hold' }, requests(family).approval, ...actions, { type: 'compact' }, { type: 'text', text: done },
  ] }] }
  await pair({ family, script, page, methods: ['oa:chat.create', 'oa:timeline.watch', 'oa:chat.send', 'oa:permission.respond'],
    async paseo({ client, workspace, provider, home }) {
      const { cwd, id: workspaceId } = workspace
      let entry
      await t.waitFor(async () => {
        const list = await client.getProvidersSnapshot({ cwd })
        entry = list.entries.find(row => row.provider === provider && row.status === 'ready')
        assert.ok(entry)
      }, { timeout: 15000 })
      // Derive the clean draft independently from the native catalog. No saved preferences or user edits.
      const models = (entry.models ?? []).filter(model => model.isSelectable !== false)
      const model = models.find(model => model.isDefault) ?? models[0]
      const modes = entry.modes ?? []
      const modeId = (modes.find(mode => mode.id === entry.defaultModeId) ?? modes[0])?.id
      const thinkingOptionId = model?.defaultThinkingOptionId ?? model?.thinkingOptions?.[0]?.id
      const config = { provider, cwd, ...(model && { model: model.id }), ...(modeId && { modeId }),
        ...(thinkingOptionId && { thinkingOptionId }) }
      const opening = { config, workspaceId, initialPrompt: prompt,
        clientMessageId: crypto.randomUUID() + ':initial-message', idempotencyKey: crypto.randomUUID() }
      const agent = await client.createAgent(opening)
      await t.waitFor(async () => assert.equal((await client.fetchAgent({ agentId: agent.id })).agent.status, 'idle'),
        { timeout: 15000 })
      const args = [agent.id, next, { messageId: crypto.randomUUID(), activeTurnBehavior: 'steer', attachments: [] }]
      const receipt = await client.sendAgentMessage(...args)
      writeFileSync(home + '/reply', '')
      const pending = async () => (await client.fetchAgent({ agentId: agent.id })).agent.pendingPermissions
      await t.waitFor(async () => assert.equal((await pending()).length, 1), { timeout: 15000 })
      const respond = [agent.id, (await pending())[0].id, { behavior: 'allow', selectedActionId: 'accept' }]
      const resolution = await client.respondToPermissionAndWait(...respond)
      await t.waitFor(async () => {
        const result = await client.fetchAgentTimeline(agent.id, {
          direction: 'tail', limit: 40, projection: 'projected', wholeTurns: true,
        })
        assert.ok(result.entries.some(entry => entry.item.text === done))
      }, { timeout: 15000 })
      return { opening, agentId: agent.id, args, receipt, respond, resolution }
    },
    async browser({ page, home }) {
      await page.locator('textarea.input').fill(prompt)
      await page.getByRole('button', { name: '发送', exact: true }).click()
      await page.getByText(answer, { exact: true }).waitFor({ timeout: 15000 })
      const input = page.locator('textarea.input')
      await input.fill(next)
      await page.getByRole('button', { name: '发送', exact: true }).waitFor()
      await visible(page, { selector: '.bubble', text: next, key: 'Enter' }, () => input.press('Enter'))
      writeFileSync(home + '/reply', '')
      await page.getByRole('button', { name: '允许一次', exact: true }).click({ timeout: 15000 })
      await page.getByText(done, { exact: true }).waitFor({ timeout: 15000 })
      assert.equal(errors.length, 0)
    },
    check(a, b) {
      const create = b.value.find(row => row.native === 'createAgent')
      assert.ok(b.value.some(row => row.native === 'observeTimeline' && row.events[0].kind === 'snapshot'))
      const send = b.value.find(row => row.native === 'sendAgentMessage')
      assert.equal(overhead(b.value, 'oa:chat.send').length, 1)
      const respond = b.value.find(row => row.native === 'respondToPermissionAndWait')
      assert.equal(b.value.filter(row => row.method === 'oa:permission.respond').length, 1)
      // Creation can race persistence. The same-call probe above compares its full snapshot and every watch event.
      // Across services compare the stable receipt plus the complete operation with its original agent identity.
      const actual = { opening: create.args[0], agentId: create.events[0].value.id,
        args: send.args, receipt: send.events[0].value,
        respond: respond.args, resolution: respond.events[0].value }
      const ids = ['opening.workspaceId', 'opening.clientMessageId', 'opening.idempotencyKey',
        'agentId', 'args.0', 'args.2.messageId', 'respond.0', 'respond.1',
        'resolution.agentId', 'resolution.requestId']
      same(a.value, actual, { roots: [a.root, b.root], fields: path => ids.includes(path.join('.')) ? 'id' : undefined })
    },
  })
})
