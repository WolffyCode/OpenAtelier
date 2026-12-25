/** Extensions kept in memory, for a directory whose test is about something else, and to look at what was stored. */
import { join } from 'node:path'
import type { CredentialRecord } from '@deepseek-ai/dsh-credentials'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { ResourceSource } from '@openatelier/agent-contracts/host'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import type { EarlierStore } from '../../src/earlier-texts.ts'
import { dropGone, nothingStored, type StoredExtensions } from '../../src/extension-store.ts'
import { PluginCopies, SkillCopies } from '../../src/plugin-copies.ts'
import { Extensions, type SecretStore } from '../../src/extensions.ts'
import { Roles } from '../../src/roles.ts'
import { Changes } from '../../src/subscriptions.ts'

/** What a Session carries when nothing was added. */
export const carriesNothing = { carried: { pluginIds: [], mcpServerIds: [] } } as const

/** Earlier conversations kept in memory. */
export function memoryEarlier(texts = new Map<string, string>()): EarlierStore {
  return {
    keep: (id, text) => {
      texts.set(id, text)
      return Promise.resolve()
    },
    read: id => Promise.resolve(texts.get(id)),
    drop: (id) => {
      texts.delete(id)
      return Promise.resolve()
    },
    clean: (isWanted) => {
      for (const id of texts.keys()) if (!isWanted(brandString<OaSessionId>(id))) texts.delete(id)
      return Promise.resolve()
    },
  }
}

/** Resolves nothing, for a provider whose Sessions carry nothing. */
export const noResources: ResourceSource = {
  resolve: () => Promise.resolve({ plugins: [], mcpServers: [], instructions: '' }), earlier: memoryEarlier(),
}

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

/** @param copies Where plugins and skills are copied to, for a test that adds some. */
export function memoryExtensions(copies = '/nowhere') {
  let state = nothingStored()
  const records = new Map<string, CredentialRecord>()
  const secrets = memorySecrets(records)
  const store = {
    changes: new Changes(),
    path: join(copies, 'extensions.json'),
    get state() { return state },
    update: <T>(edit: (draft: StoredExtensions) => T): Promise<T> => {
      const draft = structuredClone(state)
      const result = edit(draft)
      dropGone(draft)
      state = draft
      store.changes.publish()
      return Promise.resolve(result)
    },
  }
  const extensions = new Extensions(store, secrets, new PluginCopies(join(copies, 'plugins')), new SkillCopies(join(copies, 'skills')), memoryEarlier())
  return { extensions, roles: new Roles(store), store, records }
}
