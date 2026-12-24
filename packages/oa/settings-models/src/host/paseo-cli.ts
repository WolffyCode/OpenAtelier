/** The providers of Claude Code and Codex, which their own plugins keep as `suppliers`, `official` and `defaultSupplier`. */
import type { OwnAccountConfig } from '@openatelier/agent-directory-paseo'
import type { LaunchVariable, SupplierConfig } from '@openatelier/agent-claude'
import { inOrder, isSecretName, lineOf, OWN_ACCOUNT, wordsOf } from '../rules.ts'
import type { CliKind, ProviderInput, ProviderModel, ProviderSettings, ProviderVariable } from '../types.ts'
import { type CliProviders, newId, type ProviderList, sorted } from './cli.ts'
import type { Keys } from './keys.ts'
import type { Row, RowConfig } from './rows.ts'

/** A connection as it is written. Codex's have the same fields, without the ones only Claude Code knows. */
type Written = Partial<SupplierConfig>
type WrittenModel = SupplierConfig['models'][number]

const KEEP = { kind: 'keep' } as const

function suppliersIn({ suppliers }: RowConfig): Written[] {
  return (suppliers ?? []) as Written[]
}

function officialIn({ official }: RowConfig): OwnAccountConfig {
  return official ?? {}
}

function modelOf({ id, label, contextWindow, strengths = [], defaultStrength }: WrittenModel): ProviderModel {
  return {
    id, name: label, strengths: strengths.map(level => level.id),
    ...contextWindow === undefined ? {} : { contextWindow }, ...defaultStrength === undefined ? {} : { defaultStrength },
  }
}

/** A model as it is written; what the page does not show of the one before stays. */
function writtenModel(model: ProviderModel, before: readonly WrittenModel[]): WrittenModel {
  const { id, name, contextWindow, strengths, defaultStrength } = model
  const { description } = before.find(known => known.id === id) ?? {}
  return {
    id, label: name.trim() === '' ? id : name.trim(), ...description === undefined ? {} : { description },
    ...contextWindow === undefined ? {} : { contextWindow }, ...defaultStrength === undefined ? {} : { defaultStrength },
    ...strengths.length === 0 ? {} : { strengths: inOrder(strengths).map(level => ({ id: level, label: level })) },
  }
}

function turned({ enabled: _enabled, ...written }: Written, isOn: boolean): Written {
  return isOn ? written : { ...written, enabled: false }
}

/** Claude Code's or Codex's providers. */
export class PaseoCliProviders implements CliProviders {
  /**
   * @param kind - which of the two.
   * @param row - its plugin's configuration.
   * @param keys - where the keys are stored.
   */
  constructor(readonly kind: Exclude<CliKind, 'deepseek'>, private readonly row: Row, private readonly keys: Keys) {}

  async read(): Promise<ProviderList> {
    const config = this.row.read()
    const official = officialIn(config)
    const others = await Promise.all(suppliersIn(config).map(async (written, index) => this.settingsOf(written, index)))
    const { defaultSupplier } = config
    return {
      providers: others.toSpliced(official.position ?? 0, 0, this.ownAccount(official)),
      ...typeof defaultSupplier === 'string' ? { defaultProviderId: defaultSupplier } : {},
    }
  }

  async save(id: string | undefined, input: ProviderInput): Promise<string> {
    if (id === OWN_ACCOUNT) {
      await this.row.write(config => ({ ...config, official: { ...officialIn(config), models: input.models.map(ownModel) } }))
      return id
    }
    const before = suppliersIn(this.row.read()).find(written => written.id === id)
    const own = id ?? newId(input.name)
    const isAddress = input.way === 'address'
    const keyName = isAddress ? await this.keys.keep(before?.credential, input.key, `${this.kind} ${own}`) : undefined
    const variables = isAddress ? [] : await this.storeVariables(before, input.variables, own)
    await this.row.write((config) => {
      const next = this.written(own, input, { before, keyName, variables })
      const all = suppliersIn(config)
      const isThere = all.some(written => written.id === own)
      return { ...config, suppliers: isThere ? all.map(written => (written.id === own ? next : written)) : [...all, next] }
    })
    if (input.key.kind === 'clear') await this.keys.clear(before?.credential)
    await this.keys.forget(namesIn(before))
    return own
  }

  async remove(id: string): Promise<void> {
    const removed = suppliersIn(this.row.read()).find(written => written.id === id)
    await this.row.write(({ defaultSupplier, ...config }) => ({
      ...config, ...defaultSupplier === undefined || defaultSupplier === id ? {} : { defaultSupplier },
      suppliers: suppliersIn(config).filter(written => written.id !== id),
    }))
    await this.keys.forget(namesIn(removed))
  }

  async order(ids: readonly string[]): Promise<void> {
    await this.row.write(config => ({
      ...config, suppliers: sorted(suppliersIn(config), ids, ({ id }) => id),
      official: { ...officialIn(config), position: Math.max(0, ids.indexOf(OWN_ACCOUNT)) },
    }))
  }

  async turn(id: string, isOn: boolean): Promise<void> {
    await this.row.write(({ defaultSupplier, ...config }) => ({
      ...config, ...defaultSupplier === undefined || !isOn && defaultSupplier === id ? {} : { defaultSupplier },
      ...id === OWN_ACCOUNT
        ? { official: { ...officialIn(config), enabled: isOn } }
        : { suppliers: suppliersIn(config).map(written => (written.id === id ? turned(written, isOn) : written)) },
    }))
  }

  async setDefault(id: string | undefined): Promise<void> {
    await this.row.write(({ defaultSupplier: _before, ...config }) => ({ ...config, ...id === undefined ? {} : { defaultSupplier: id } }))
  }

  keyNameOf(id: string): string | undefined {
    return suppliersIn(this.row.read()).find(written => written.id === id)?.credential
  }

  keyNames(): readonly string[] {
    return suppliersIn(this.row.read()).flatMap(namesIn)
  }

  private ownAccount({ enabled = false, models = [] }: OwnAccountConfig): ProviderSettings {
    return {
      id: OWN_ACCOUNT, name: '', note: '', way: 'own', isOn: enabled, isFixed: true, address: '', key: { isStored: false },
      command: '', directory: '', variables: [], models: models.map(({ id, label = '', strengths = [], defaultStrength }) => ({
        id, name: label, strengths, ...defaultStrength === undefined ? {} : { defaultStrength },
      })),
    }
  }

  private async settingsOf(written: Written, index: number): Promise<ProviderSettings> {
    const { id, label, note = '', enabled = true, baseUrl = '', credential, launch, models, fallbackModel } = written
    const variables = await Promise.all((launch?.environment ?? []).map(async ({ name, value = '', credential: stored }): Promise<ProviderVariable> => ({
      name, value: stored === undefined ? value : (await this.keys.stateOf(stored)).preview ?? '', isStored: stored !== undefined,
    })))
    return {
      // The same stand-in the adapter gives one without a name of its own, so the page can remove it.
      id: id ?? `unnamed-${String(index + 1)}`, name: label ?? id ?? '', note, way: launch === undefined ? 'address' : 'command', isOn: enabled, isFixed: false,
      address: baseUrl, key: await this.keys.stateOf(credential),
      command: launch === undefined ? '' : lineOf([launch.command, ...launch.arguments ?? []]), directory: launch?.configDirectory ?? '', variables,
      models: Array.isArray(models) ? models.map(modelOf) : [], ...fallbackModel === undefined ? {} : { fallbackModel },
    }
  }

  private written(id: string, input: ProviderInput, { before, keyName, variables }: Kept): Written {
    const { launch: _launch, baseUrl: _address, credential: _key, note: _note, fallbackModel: _fallback, ...rest } = before ?? {}
    const [command = '', ...args] = wordsOf(input.command) ?? []
    const shell = {
      ...rest, id, label: input.name.trim(), ...input.note.trim() === '' ? {} : { note: input.note.trim() },
      models: input.models.map(model => writtenModel(model, before?.models ?? [])),
    }
    if (input.way === 'address') {
      const fallbackModel = this.kind === 'claude' ? input.fallbackModel?.trim() ?? '' : ''
      return {
        ...shell, baseUrl: input.address.trim(), ...keyName === undefined ? {} : { credential: keyName },
        ...fallbackModel === '' ? {} : { fallbackModel },
      }
    }
    return {
      ...shell, launch: {
        command, ...args.length === 0 ? {} : { arguments: args }, configDirectory: input.directory.trim(),
        ...variables.length === 0 ? {} : { environment: [...variables] },
      },
    }
  }

  /** A secret variable the user did not touch keeps its key; a new value of it replaces that. */
  private async storeVariables(
    before: Written | undefined, variables: readonly ProviderVariable[], owner: string,
  ): Promise<LaunchVariable[]> {
    const known = before?.launch?.environment ?? []
    return Promise.all(variables.map(async ({ name, value, isStored }) => {
      const stored = known.find(variable => variable.name === name)?.credential
      if (isStored && stored !== undefined) return { name, credential: stored }
      if (!isSecretName(name)) return { name, value }
      const credential = await this.keys.keep(stored, value === '' ? KEEP : { kind: 'set', value }, `${owner} ${name}`)
      return credential === undefined ? { name, value } : { name, credential }
    }))
  }
}

/** What goes over from the provider before, and what was just stored. */
interface Kept {
  readonly before: Written | undefined
  readonly keyName: string | undefined
  readonly variables: readonly LaunchVariable[]
}

function namesIn(written: Written | undefined): string[] {
  const variables = written?.launch?.environment ?? []
  return [written?.credential, ...variables.map(({ credential }) => credential)].filter(name => name !== undefined)
}

function ownModel({ id, name, strengths, defaultStrength }: ProviderModel): NonNullable<OwnAccountConfig['models']>[number] {
  return { id, ...name.trim() === '' ? {} : { label: name.trim() }, strengths: inOrder(strengths), ...defaultStrength === undefined ? {} : { defaultStrength } }
}
