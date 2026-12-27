/** Runs what plugins add before a conversation is created or a message is sent. */
import {
  type BeforeCreate, type BeforeSend, type CreateAgentRequestOptions, createBackendError, type OutgoingMessage, type PluginId,
} from '@openatelier/backend-contract'
import type { Hooks } from './contract.ts'

/** How long plugins may take. */
export interface HookLimits {
  /** Milliseconds for one plugin. */
  readonly eachMs: number
  /** Milliseconds for all plugins of one point together. */
  readonly togetherMs: number
}

interface Registered<Hook> {
  readonly plugin: PluginId
  readonly hook: Hook
}

/** Gives a plugin's function its time and no more. It may go on afterwards; nobody waits for it. */
async function inTime<Result>(limitMs: number, run: (signal: AbortSignal) => Result | Promise<Result>): Promise<Result> {
  const timer = new AbortController()
  const late = Promise.withResolvers<never>()
  const timeout = setTimeout(() => {
    const error = /* plain-error: Reported with the plugin's name. */ new Error('It took too long')
    timer.abort(error)
    late.reject(error)
  }, limitMs)
  try {
    return await Promise.race([run(timer.signal), late.promise])
  } finally {
    clearTimeout(timeout)
  }
}

function added<Hook>(list: Set<Registered<Hook>>, plugin: PluginId, hook: Hook): () => void {
  const entry = { plugin, hook }
  list.add(entry)
  return () => { list.delete(entry) }
}

/**
 * Makes the two points.
 * @param limits - how long plugins may take.
 * @returns the points, with no plugin on them.
 */
export function createHooks({ eachMs, togetherMs }: HookLimits): Hooks {
  const creating = new Set<Registered<BeforeCreate>>()
  const sending = new Set<Registered<BeforeSend>>()
  const remaining = (startedAt: number) => Math.max(0, Math.min(eachMs, startedAt + togetherMs - performance.now()))
  return {
    get isEmpty() {
      return creating.size === 0 && sending.size === 0
    },
    beforeCreate: (plugin, hook) => added(creating, plugin, hook),
    beforeSend: (plugin, hook) => added(sending, plugin, hook),
    async runBeforeCreate(options, skip) {
      const startedAt = performance.now()
      let current: CreateAgentRequestOptions = options
      for (const { plugin, hook } of [...creating]) {
        if (skip.includes(plugin)) continue
        try {
          const { provider, systemPrompt, mcpServers, providerOptions, metadata } = await inTime(
            remaining(startedAt), signal => hook(current, signal),
          )
          const set = Object.entries({ provider, systemPrompt, mcpServers, providerOptions, metadata })
          current = { ...current, ...Object.fromEntries(set.filter(([, value]) => value !== undefined)) }
        } catch (cause) {
          const reason = cause instanceof Error ? cause.message : String(cause)
          throw Object.assign(createBackendError({ message: reason, code: 'oa/hook-failed', pluginId: plugin }), { cause })
        }
      }
      return current
    },
    async runBeforeSend(message, agentId) {
      const startedAt = performance.now()
      const failed: PluginId[] = []
      let current: OutgoingMessage = message
      for (const { plugin, hook } of [...sending]) {
        try {
          const outgoing = { ...agentId === undefined ? {} : { agentId }, message: current }
          current = await inTime(remaining(startedAt), signal => hook(outgoing, signal))
        } catch (_reportedByName) {
          failed.push(plugin)
        }
      }
      return { message: current, failed }
    },
  }
}
