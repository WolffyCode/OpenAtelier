/** Extensions kept in memory, for a directory whose test is about something else, and to look at what was stored. */
import type { CredentialRecord } from '@deepseek-ai/dsh-credentials'
import type { ResourceSource } from '@openatelier/agent-contracts/host'
import type { StoredExtensions } from '../../src/extension-store.ts'
import { Extensions, type SecretStore } from '../../src/extensions.ts'

/** What a Session carries when nothing was added. */
export const carriesNothing = { carried: { pluginIds: [], mcpServerIds: [], instructions: false } } as const

/** Resolves nothing, for a provider whose Sessions carry nothing. */
export const noResources: ResourceSource = { resolve: () => Promise.resolve({ plugins: [], mcpServers: [], instructions: '' }) }

export function memorySecrets(records = new Map<string, CredentialRecord>()): SecretStore {
  return {
    readRecord: key => Promise.resolve(records.get(key)),
    modifyRecord: async (key, mutate) => {
      const next = await mutate(records.get(key))
      if (next) records.set(key, next)
      return records.get(key)
    },
    deleteRecord: (key) => {
      records.delete(key)
      return Promise.resolve()
    },
  }
}

export function memoryExtensions() {
  let state: StoredExtensions = { formatVersion: 1, plugins: [], mcpServers: [], instructions: '' }
  const records = new Map<string, CredentialRecord>()
  const secrets = memorySecrets(records)
  const store = {
    get state() { return state },
    update: <T>(edit: (draft: StoredExtensions) => T): Promise<T> => {
      const draft = structuredClone(state)
      const result = edit(draft)
      state = draft
      return Promise.resolve(result)
    },
  }
  return { extensions: new Extensions(store, secrets), store, records }
}
