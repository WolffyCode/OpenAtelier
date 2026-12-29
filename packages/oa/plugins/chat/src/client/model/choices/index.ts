import { methods, remoteError } from '@openatelier/contracts-backend'
import type { ChatPart } from '../types.ts'
import { canSelectProvider } from './catalog.ts'

export function choices(provider?: string): ChatPart<'choices'> {
  return {
    initial: { providers: null, draft: provider ? { provider } : {}, error: null },
    start({ read, write, backend }) {
      let generation = 0
      let timer: ReturnType<typeof setTimeout> | undefined
      function reset() {
        generation++
        clearTimeout(timer)
      }
      async function refreshProviders() {
        const client = backend()
        const { agent, bootstrap } = read().session
        const cwd = agent?.cwd ?? bootstrap?.workspace?.cwd
        if (!client || !cwd) return
        reset()
        const owner = generation
        try {
          const providers = await client[methods.providers]({ cwd })
          if (owner !== generation) return
          const { draft } = read().choices
          const first = providers.entries.find(canSelectProvider)
          if (!agent && providers.entries.some(entry => entry.enabled && entry.status === 'loading')) {
            timer = setTimeout(refreshProviders, 1500)
          }
          write({ providers, error: null, draft: agent || draft.provider || !first ? draft : { provider: first.provider } })
        } catch (error) {
          if (owner === generation) write({ error: remoteError(error) })
        }
      }
      function setProvider(provider: string) {
        const { session, choices } = read()
        if (session.target || !choices.providers?.entries.some(entry => entry.provider === provider && canSelectProvider(entry))) return
        write({ draft: { provider } })
      }
      return {
        commands: { setProvider, refreshProviders }, connected: refreshProviders, refreshing: reset, disconnected: reset, dispose: reset,
        restore({ provider }) {
          if (provider !== read().choices.draft.provider) write({ draft: provider ? { provider } : {} })
        },
      }
    },
  }
}
