/** The stored keys of the providers. A key passes through here once, on its way into the store. */
import { randomBytes } from 'node:crypto'
import { type CredentialProvider, credentialRef, isCredentialRefName } from '@deepseek-ai/dsh-credentials'
import type { KeyChange, KeyState } from '../types.ts'

/** The part of the credential store the providers use. */
export type KeyStore = Pick<CredentialProvider, 'describe' | 'resolve' | 'set' | 'unset'>

/** The keys of every provider of every CLI. */
export class Keys {
  /**
   * @param store - the Host's credential store.
   * @param namesInUse - tells the names every provider's settings hold now.
   */
  constructor(private readonly store: KeyStore, private readonly namesInUse: () => ReadonlySet<string>) {}

  /**
   * @param name - the name of a key; undefined for a provider without one.
   * @returns whether it is stored, and how it begins and ends.
   */
  async stateOf(name: string | undefined): Promise<KeyState> {
    if (name === undefined || !isCredentialRefName(name)) return { isStored: false }
    const { configured, masked } = await this.store.describe(credentialRef(name))
    return { isStored: configured, ...masked === undefined ? {} : { preview: masked } }
  }

  /**
   * @param name - the name of a key.
   * @returns the key, for asking its own endpoint; it is never told to a window.
   */
  async read(name: string | undefined): Promise<string | undefined> {
    if (name === undefined || !isCredentialRefName(name)) return undefined
    return (await this.store.resolve(credentialRef(name)))?.value
  }

  /**
   * Store what the user typed. It goes before the settings that name it are written, so no provider is offered without its key.
   * @param name - the key's name now; undefined for a provider without one.
   * @param change - what the user did.
   * @param owner - what a new name is made from.
   * @returns the name the settings hold from now on; undefined for a provider without a key.
   */
  async keep(name: string | undefined, change: KeyChange, owner: string): Promise<string | undefined> {
    if (change.kind !== 'set' || change.value.trim() === '') return name
    const own = name ?? newName(owner)
    await this.store.set(credentialRef(own), change.value.trim())
    return own
  }

  /**
   * Delete keys no provider's settings name any more. It goes after those are written.
   * @param names - the keys that may have become unused.
   */
  async forget(names: Iterable<string | undefined>): Promise<void> {
    const inUse = this.namesInUse()
    for (const name of new Set(names)) {
      if (name !== undefined && isCredentialRefName(name) && !inUse.has(name)) await this.store.unset(credentialRef(name))
    }
  }

  /**
   * Delete a key its provider goes on naming, as the user asked for.
   * @param name - the key.
   */
  async clear(name: string | undefined): Promise<void> {
    if (name !== undefined && isCredentialRefName(name)) await this.store.unset(credentialRef(name))
  }
}

/** A name no other key has: the store may hold one the user made for something else. */
function newName(owner: string): string {
  const words = owner.toUpperCase().replaceAll(/[^A-Z0-9]+/g, '_')
  return `OA_${words}_${randomBytes(4).toString('hex').toUpperCase()}`
}
