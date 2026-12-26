/** What a Session brings to its agent, as the agent's metadata remembers it. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { McpServerId, PluginId } from '@openatelier/agent-contracts/extensions'
import type { Carried } from '@openatelier/agent-contracts/host'
import type { SessionState, SupplierId } from '@openatelier/agent-contracts/public'
import { fieldsOf, listOf, textOf } from '@openatelier/agent-directory/parsing'
import { launchMetadataKey } from '@openatelier/paseo-runtime/supplier-names'
import type { JsonValue } from '@getpaseo/protocol/agent-types'

type Metadata = Readonly<Record<string, unknown>>

/** What a Session brings to its agent, kept in the agent's metadata. */
export interface Launch extends Carried {
  readonly directories: readonly string[]
  readonly personaId?: string
  /** Models of one connection, of no use on another one the Session moves to. */
  readonly fallback?: { readonly supplierId: SupplierId; readonly modelIds: readonly string[] }
}

/** What the reader of a Session is shown of it. */
export type Brought = Pick<SessionState, 'plugins' | 'mcpServers' | 'directories' | 'personaId' | 'fallbackModelIds'>

/** @param launch What a Session brings.
 * @returns The metadata that remembers it, and has the runtime's plugin refuse a start nothing was handed over for.
 */
export function launchMetadata({ pluginIds, mcpServerIds, directories, personaId, fallback }: Launch): Record<string, JsonValue> {
  return {
    [launchMetadataKey]: {
      pluginIds: [...pluginIds], mcpServerIds: [...mcpServerIds], directories: [...directories],
      ...(personaId === undefined ? {} : { personaId }),
      ...(fallback ? { fallback: { supplierId: fallback.supplierId, modelIds: [...fallback.modelIds] } } : {}),
    },
  }
}

/** @param metadata An agent's metadata.
 * @returns What its Session brings.
 */
export function launchOf(metadata: Metadata | undefined): Launch {
  const kept = fieldsOf(metadata?.[launchMetadataKey])
  const texts = (value: unknown) => listOf(value).filter(item => typeof item === 'string')
  const personaId = textOf(kept.personaId)
  const fallback = fieldsOf(kept.fallback)
  const supplierId = textOf(fallback.supplierId)
  return {
    pluginIds: texts(kept.pluginIds).map(id => brandString<PluginId>(id)),
    mcpServerIds: texts(kept.mcpServerIds).map(id => brandString<McpServerId>(id)),
    directories: texts(kept.directories),
    ...(personaId === undefined ? {} : { personaId }),
    ...(supplierId === undefined ? {} : {
      fallback: { supplierId: brandString<SupplierId>(supplierId), modelIds: texts(fallback.modelIds) },
    }),
  }
}
