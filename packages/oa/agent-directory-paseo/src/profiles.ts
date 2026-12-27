/** One Host owns the daemon's read-modify-write sequence for every window. */
import { isDeepStrictEqual } from 'node:util'
import { createHash, randomUUID } from 'node:crypto'
import type { AgentProfile } from '@getpaseo/protocol/messages'
import type { ProfileDirectory } from '@openatelier/agent-contracts/host'
import type { ConfigChange, LaunchProfile, ProfileFields, ProfileRef, ProfileRequest, SupplierEntry } from '@openatelier/agent-contracts/public'
import type { Runtime } from '@openatelier/paseo-runtime'
import { delivered, ProviderFailure } from './failure.ts'
import { checkChange } from './options.ts'
import { valueOf, withLease } from './leases.ts'

interface ProfileConfig { config: { agentProfiles?: AgentProfile[] | undefined } }

/** Only the daemon configuration calls used by the Host. */
export interface ProfileClient {
  getDaemonConfig(): Promise<ProfileConfig>
  patchDaemonConfig(patch: { agentProfiles: AgentProfile[] }): Promise<ProfileConfig>
}

function revision(entry: AgentProfile): string {
  return createHash('sha256').update(JSON.stringify(entry)).digest('hex')
}

function controlsOf(entry: AgentProfile): ConfigChange[] {
  return Object.entries(entry.options ?? entry.featureValues ?? {}).flatMap(([configId, value]) => {
    if (typeof value !== 'boolean' && typeof value !== 'string') return []
    return [{ configId, value }]
  })
}

function visible({ name, provider, icon, color, model, modeId, thinkingOptionId, notes }: ProfileFields | AgentProfile): Omit<ProfileFields, 'featureValues'> {
  return {
    name, provider, ...(notes && { notes }), ...(icon && { icon }), ...(color && { color }), ...(model && { model }),
    ...(modeId && { modeId }), ...(thinkingOptionId && { thinkingOptionId }),
  }
}

/** @param entries Current daemon records.
 * @param ref The exact revision selected by the window.
 * @returns The Host record, including fields that must never be supplied by a window.
 */
export function selectedProfile(entries: readonly AgentProfile[], ref: ProfileRef): AgentProfile {
  const matches = entries.filter(entry => entry.id === ref.id)
  const entry = matches[0]
  if (!entry || matches.length !== 1 || revision(entry) !== ref.revision) {
    throw new ProviderFailure('conflict', 'The launch profile changed')
  }
  return entry
}

/** @param fields Settings to use.
 * @param suppliers Current provider identities, never display names.
 * @param modes Available permission levels.
 * @returns The only eligible account, refusing ambiguous and retired targets.
 */
export function profileTarget(
  fields: ProfileFields | AgentProfile, suppliers: readonly SupplierEntry[], modes: readonly { id: string }[],
): SupplierEntry {
  const matches = suppliers.filter(entry => entry.providerId === fields.provider)
  const supplier = matches[0]
  if (!supplier || matches.length !== 1 || supplier.unlisted || supplier.problem || supplier.status !== 'ready') {
    throw new ProviderFailure('not-found', 'The profile provider is unavailable')
  }
  const model = supplier.models.find(item => item.id === (fields.model || supplier.defaultModelId))
  if (!model || (fields.thinkingOptionId && !model.strengths.some(item => item.id === fields.thinkingOptionId))
    || (fields.modeId && !modes.some(item => item.id === fields.modeId))) {
    throw new ProviderFailure('invalid', 'The profile selection is no longer offered')
  }
  return supplier
}

async function check(fields: ProfileFields, directory: ProfileDirectory) {
  const agent = await directory.resolve(fields.provider)
  if (agent.unlisted || agent.removed || agent.availability !== 'ready') {
    throw new ProviderFailure('not-found', 'The profile agent is unavailable')
  }
  const supplier = profileTarget(fields, agent.suppliers, agent.modes)
  return { agent, supplier }
}

async function revised(current: AgentProfile[], request: ProfileRequest, directory: ProfileDirectory): Promise<AgentProfile[]> {
  if (request.kind === 'list') return current
  const original = request.kind === 'create' ? undefined : selectedProfile(current, request.ref)
  const index = original ? current.indexOf(original) : -1
  if (!('fields' in request) && request.kind !== 'move') {
    if (request.kind === 'remove') return current.toSpliced(index, 1)
    if (original) await check(visible(original), directory)
    return current
  }
  if (request.kind === 'move') {
    if (!original) throw new ProviderFailure('conflict', 'Missing profile')
    const to = current.indexOf(selectedProfile(current, request.target))
    return current.toSpliced(index, 1).toSpliced(to, 0, original)
  }
  const fields = visible(request.fields)
  const name = fields.name.trim()
  if (!name || !fields.provider || !fields.model) throw new ProviderFailure('invalid', 'Incomplete launch profile')
  const sameModel = fields.provider === original?.provider && fields.model === original.model
  const values = request.fields.featureValues
  const keep = sameModel && (values === undefined || isDeepStrictEqual(values, controlsOf(original)))
  const saved: AgentProfile = { ...fields, id: request.kind === 'edit' ? request.ref.id : randomUUID(), name }
  if (!sameModel || fields.modeId !== original.modeId || fields.thinkingOptionId !== original.thinkingOptionId || !keep && values?.length) {
    const { agent, supplier } = await check(fields, directory)
    if (!keep && values?.length) {
      const controls = await directory.controls(agent.id, supplier.id, fields.model)
      for (const change of values) checkChange(controls.filter(item => item.category !== 'planning'), change)
      saved.options = Object.fromEntries(values.map(({ configId, value }) => [configId, value]))
    }
  }
  if (keep) {
    if (original.options !== undefined) saved.options = original.options
    if (original.featureValues !== undefined) saved.featureValues = original.featureValues
  }
  if (request.kind === 'copy') return current.toSpliced(index + 1, 0, saved)
  return request.kind === 'edit' ? current.toSpliced(index, 1, saved) : [...current, saved]
}

/** Shared across all registered agents of a Host. */
export class ProfileStore {
  private tail = Promise.resolve()

  constructor(private readonly runtime: Runtime<ProfileClient>) {}

  /** @param request One operation from the picker or editor.
   * @param directory Directory against which to check the target.
   * @param signal Caller lifetime.
   * @returns The current list without private creation fields.
   */
  access(request: ProfileRequest, directory: ProfileDirectory, signal: AbortSignal): Promise<LaunchProfile[]> {
    const pending = this.tail.then(() => withLease(this.runtime, signal, async (guard) => {
      const current = (await guard.run(client => client.getDaemonConfig())).take().config.agentProfiles ?? []
      const agentProfiles = await revised(current, request, directory)
      if (agentProfiles === current) return current
      const { config } = await guard.write(client => client.patchDaemonConfig({ agentProfiles })).catch((error: unknown) => {
        throw delivered(error)
      })
      if (!config.agentProfiles) throw new ProviderFailure('unknown-result', 'No saved profiles returned')
      return config.agentProfiles
    }, ({ outcome }) => valueOf(outcome).map(entry => ({ ...visible(entry), id: entry.id,
      revision: revision(entry), featureValues: controlsOf(entry) }))))
    this.tail = pending.then(() => {}, () => {})
    return pending
  }
}
