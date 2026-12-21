/** Relays and other endpoints that speak Anthropic's API, configured with a reference to a stored key. */
import { brandString } from '@deepseek-ai/dsh-brand'
import { type CredentialRef, credentialRef } from '@deepseek-ai/dsh-credentials'
import type { SupplierId } from '@openatelier/agent-contracts/public'
import type { PaseoSupplier } from '@openatelier/agent-directory-paseo'

/** A thinking level of a model. */
export interface SupplierStrength {
  /** Identifier Claude Code takes for the level, such as `low`. */
  id: string
  /** Name shown for the level. */
  label: string
}

/** A model a connection offers. */
export interface SupplierModel {
  /** Identifier the endpoint takes. */
  id: string
  /** Name shown for the model. */
  label: string
  /** One line about the model. */
  description?: string
  /** Thinking levels the endpoint takes for it, from the least to the most. */
  strengths?: SupplierStrength[]
}

/** One connection besides the user's own account. */
export interface SupplierConfig {
  /** Stays the same for as long as Sessions use the connection. */
  id: string
  /** Name shown to the user. */
  label: string
  /** Address of the endpoint. */
  baseUrl: string
  /** Name of the key in the credential store. The key itself is never written here. */
  credential: string
  /** Models offered, the default one first. */
  models: SupplierModel[]
}

/** Reads a stored key. The Host's credential service satisfies it. */
export interface KeyStore {
  resolve(ref: CredentialRef): Promise<{ readonly value: string } | undefined>
}

const ownAccount = 'official'

/** @param configs Connections from the deployment.
 * @param keys Where their keys are stored.
 * @returns The connections for the daemon.
 * @throws When a connection could not be told from another one or has no model.
 */
export function suppliersOf(configs: readonly SupplierConfig[], keys: KeyStore): PaseoSupplier[] {
  const ids = new Set<string>([ownAccount])
  return configs.map(({ id, label, baseUrl, credential, models }) => {
    const isUsable = !ids.has(id) && URL.canParse(baseUrl) && models.length > 0
    if (!isUsable) {
      throw /* plain-error: Deployment settings fail loud at load. */ new TypeError(
        `Connection ${id} needs an id of its own, a valid address and a model`,
      )
    }
    ids.add(id)
    const reference = credentialRef(credential)
    return {
      id: brandString<SupplierId>(id), label,
      models: models.map(({ id: modelId, label: name, description = '', strengths = [] }) => ({
        id: modelId, label: name, description, strengths: strengths.map(level => ({ ...level, description: '' })),
      })),
      ...(models[0] ? { defaultModelId: models[0].id } : {}),
      environment: async () => {
        const key = await keys.resolve(reference)
        return key && { ANTHROPIC_BASE_URL: baseUrl, ANTHROPIC_AUTH_TOKEN: key.value }
      },
    }
  })
}
