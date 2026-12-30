import { methods, remoteError, type AgentSnapshotPayload, type PreferenceEdit } from '@openatelier/contracts-backend'
import { canSelectModel, findModel, resolveThinkingOptionId } from './catalog.ts'
import type { ChoiceDraft, ChoicesState, PartHost } from '../types.ts'

type Setting = { slot: 'model' | 'thinking'; value: string | null }
  | { slot: 'mode'; value: string } | { slot: 'plan_mode'; value: boolean }
type Task = {
  setting: Setting
  done: () => void
  timer?: ReturnType<typeof setTimeout>
}
type Host = PartHost<ChoicesState>

function actual(agent: AgentSnapshotPayload): ChoiceDraft {
  return { provider: agent.provider, model: agent.runtimeInfo?.model ?? agent.model,
    thinkingOptionId: agent.runtimeInfo?.thinkingOptionId ?? agent.effectiveThinkingOptionId ?? agent.thinkingOptionId,
    modeId: agent.runtimeInfo?.modeId ?? agent.currentModeId ?? undefined, providerOptions: agent.options }
}

function value(selection: ChoiceDraft, slot: Setting['slot']) {
  switch (slot) {
    case 'model': return selection.model ?? null
    case 'thinking': return selection.thinkingOptionId ?? null
    case 'mode': return selection.modeId
    case 'plan_mode': return selection.providerOptions?.plan_mode
  }
}

/** One model owns one agent. The view reads pending changes over the last native snapshot. */
export function liveSettings(host: Host, remember: (edit: PreferenceEdit) => void) {
  const { read, write, api } = host
  const pending = new Map<Setting['slot'], Task>()
  const queue: Task[] = []
  let running: Task | undefined
  let identity: string | undefined

  function reset() {
    for (const task of pending.values()) clearTimeout(task.timer)
    pending.clear()
    for (const task of queue.splice(0)) task.done()
    running?.done()
    running = undefined
    identity = undefined
  }

  function publish(change: Partial<ChoicesState> = {}) {
    const { session: { agent }, choices } = read()
    if (!agent) return
    const selection = actual(agent)
    for (const { setting } of pending.values()) {
      switch (setting.slot) {
        case 'model': {
          selection.model = setting.value
          const entry = choices.providers?.entries.find(item => item.provider === agent.provider)
          const model = findModel(entry?.models ?? [], setting.value ?? '')
          const saved = choices.preferences?.providerPreferences?.[agent.provider]?.thinkingByModel
          selection.thinkingOptionId = resolveThinkingOptionId(model, model ? saved?.[model.id] ?? '' : '') || null
          break
        }
        case 'mode': selection.modeId = setting.value; break
        case 'thinking': selection.thinkingOptionId = setting.value; break
        case 'plan_mode': selection.providerOptions = { ...selection.providerOptions, plan_mode: setting.value }; break
      }
    }
    write({ selection, opening: undefined, ...change })
  }

  function snapshot(agent: AgentSnapshotPayload) {
    const next = JSON.stringify([agent.id, agent.provider])
    const changed = identity !== next
    if (changed || agent.archivedAt) reset()
    identity = next
    for (const [slot, task] of pending) {
      if (!task.timer || value(actual(agent), slot) !== task.setting.value) continue
      clearTimeout(task.timer)
      pending.delete(slot)
    }
    publish(changed ? { settingError: null, notice: null, controls: null, controlError: null } : {})
  }

  async function run() {
    const client = api()
    const agent = read().session.agent
    if (running || !client || !agent) return
    const task = queue.shift()
    if (!task) return
    running = task
    const { setting } = task
    const { id, provider } = agent
    const guard = { expectedProvider: provider }
    try {
      let notice: ChoicesState['notice'] = null
      switch (setting.slot) {
        case 'model': await client.invoke(methods.setModel, [id, setting.value, guard]); break
        case 'mode': notice = await client.invoke(methods.setMode, [id, setting.value, guard]); break
        case 'thinking': notice = await client.invoke(methods.setThinking, [id, setting.value, guard]); break
        case 'plan_mode': notice = await client.invoke(methods.setOptions, [id, { plan_mode: setting.value }, guard]); break
      }
      if (pending.get(setting.slot) !== task) return
      if (setting.slot === 'model') remember({ provider, updates: { model: setting.value ?? '' } })
      const latest = read().session.agent
      if (latest && value(actual(latest), setting.slot) === setting.value) pending.delete(setting.slot)
      else task.timer = setTimeout(() => {
        if (pending.get(setting.slot) !== task) return
        pending.delete(setting.slot)
        publish()
      }, 1000)
      publish({ notice })
    } catch (error) {
      if (pending.get(setting.slot) !== task) return
      pending.delete(setting.slot)
      publish({ settingError: remoteError(error), notice: null })
    } finally {
      task.done()
      if (running === task) {
        running = undefined
        void run()
      }
    }
  }

  async function submit(setting: Setting) {
    const { session: { agent }, choices } = read()
    if (!api() || !agent || agent.archivedAt) return
    const { provider } = agent
    const current = choices.selection ?? actual(agent)
    if (value(current, setting.slot) === setting.value) return
    const entry = choices.providers?.entries.find(item => item.provider === provider)
    if (setting.slot === 'model' && setting.value !== null &&
        !findModel(entry?.models?.filter(canSelectModel) ?? [], setting.value)) return
    if (setting.slot === 'thinking') {
      const model = findModel(entry?.models ?? [], current.model ?? '')
      if (setting.value !== null && !model?.thinkingOptions?.some(item => item.id === setting.value)) return
      if (current.model) remember({ provider,
        updates: { model: current.model, thinkingByModel: { [current.model]: setting.value ?? '' } } })
    } else if (setting.slot === 'mode') {
      const modes = agent.availableModes.length ? agent.availableModes : entry?.modes
      if (!modes?.some(item => item.id === setting.value)) return
      remember({ provider, updates: { mode: setting.value } })
    } else if (setting.slot === 'plan_mode') remember({ provider, updates: { options: { plan_mode: setting.value } } })

    const { promise, resolve } = Promise.withResolvers<void>()
    const task = { setting, done: resolve }
    if (setting.slot === 'model') {
      clearTimeout(pending.get('thinking')?.timer)
      pending.delete('thinking')
    }
    clearTimeout(pending.get(setting.slot)?.timer)
    pending.delete(setting.slot)
    pending.set(setting.slot, task)
    const index = setting.slot === 'model' ? -1 : queue.findLastIndex(item => item.setting.slot === setting.slot)
    if (index >= 0 && index > queue.findLastIndex(item => item.setting.slot === 'model')) {
      queue[index]!.done()
      queue[index] = task
    } else queue.push(task)
    publish({ settingError: null, notice: null })
    void run()
    await promise
  }
  return { snapshot, publish, run, submit, reset }
}
