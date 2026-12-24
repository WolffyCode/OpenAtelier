/**
 * The model providers of DeepSeek's agent. The one it comes with and the others are configured where they run, by their
 * adapters; the order, the notes, which are offered and the default are kept by the agent's entry in the directory.
 */
import type { OfferedProvider } from '@openatelier/agent-directory-builtin'
import { DEEPSEEK_OWN, inOrder } from '../rules.ts'
import type { Protocol, ProviderInput, ProviderModel, ProviderSettings } from '../types.ts'
import { type CliProviders, filled, newId, type ProviderList, sorted } from './cli.ts'
import type { Keys } from './keys.ts'
import type { Row, RowConfig } from './rows.ts'

/** A model as an adapter tells it runs, with what its catalog knows of it. */
export interface RunningModel {
  readonly id: string
  readonly name: string
  readonly contextWindow?: number
  readonly strengths: readonly string[]
  readonly defaultStrength?: string
}

/** The rows the providers are spread over, and asking what runs. */
export interface DeepSeekRows {
  /** The provider the agent comes with. */
  readonly own: Row
  /** Every other one, by its route. */
  readonly others: Row
  /** What is kept beside them. */
  readonly offering: Row
  /**
   * @param provider - a route.
   * @returns its models as they run; empty when it cannot list them.
   */
  running(provider: string): Promise<readonly RunningModel[]>
}

interface WrittenModel extends Readonly<Record<string, unknown>> {
  readonly id: string
  readonly name?: unknown
  readonly contextWindow?: unknown
  readonly reasoningEfforts?: unknown
}
type Profile = Readonly<Record<string, unknown>>

const DEFAULT_KEY = 'DEEPSEEK_API_KEY'
const DEFAULT_ADDRESS = 'https://api.deepseek.com/anthropic'
const DEFAULT_PROTOCOL: Protocol = 'openai-completions'

function textIn(fields: Profile, name: string): string | undefined {
  const value = fields[name]
  return typeof value === 'string' && value !== '' ? value : undefined
}

function modelsIn(fields: Profile): WrittenModel[] {
  return Array.isArray(fields.models) ? fields.models as WrittenModel[] : []
}

function profilesIn({ providers }: RowConfig): Readonly<Record<string, Profile>> {
  return (providers ?? {}) as Readonly<Record<string, Profile>>
}

function offeredIn({ suppliers }: RowConfig): OfferedProvider[] {
  return Array.isArray(suppliers) ? suppliers as OfferedProvider[] : []
}

/** The levels a model is written with, by the name the user sees and the one that is sent. */
function effortsIn(model: WrittenModel | undefined): Readonly<Record<string, unknown>> | undefined {
  const efforts = model?.reasoningEfforts
  return typeof efforts === 'object' && efforts !== null ? efforts as Readonly<Record<string, unknown>> : undefined
}

function isSame(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((entry, index) => entry === right[index])
}

/** DeepSeek's agent's providers. */
export class DeepSeekProviders implements CliProviders {
  readonly kind = 'deepseek'

  /**
   * @param rows - where they are configured.
   * @param keys - where their keys are stored.
   */
  constructor(private readonly rows: DeepSeekRows, private readonly keys: Keys) {}

  async read(): Promise<ProviderList> {
    const offering = this.rows.offering.read()
    const offered = offeredIn(offering)
    const others = Object.entries(profilesIn(this.rows.others.read()))
    const all = await Promise.all([this.own(offered), ...others.map(([id, profile]) => this.other(id, profile, offered))])
    const { defaultSupplier } = offering
    return {
      providers: sorted(all, offered.map(({ id }) => id), ({ id }) => id),
      ...typeof defaultSupplier === 'string' ? { defaultProviderId: defaultSupplier } : {},
    }
  }

  async save(id: string | undefined, input: ProviderInput): Promise<string> {
    if (id === DEEPSEEK_OWN) {
      await this.saveOwn(input)
      return id
    }
    const own = id ?? newId(input.name)
    const before = profilesIn(this.rows.others.read())[own]
    const keyName = await this.keys.keep(before === undefined ? undefined : textIn(before, 'apiKeyEnv'), input.key, `deepseek ${own}`)
    const running = before === undefined ? [] : await this.rows.running(own)
    await this.rows.others.write(config => ({
      ...config, providers: { ...profilesIn(config), [own]: profileOf(input, profilesIn(config)[own], keyName, running) },
    }))
    if (input.key.kind === 'clear') await this.keys.clear(keyName)
    await this.offer(own, provider => ({ ...provider, note: input.note.trim() }))
    return own
  }

  async remove(id: string): Promise<void> {
    const removed = profilesIn(this.rows.others.read())[id]
    await this.rows.others.write((config) => {
      const { [id]: _removed, ...providers } = profilesIn(config)
      return { ...config, providers }
    })
    await this.rows.offering.write(({ defaultSupplier, ...config }) => ({
      ...config, ...defaultSupplier === undefined || defaultSupplier === id ? {} : { defaultSupplier },
      suppliers: offeredIn(config).filter(provider => provider.id !== id),
    }))
    await this.keys.forget([removed === undefined ? undefined : textIn(removed, 'apiKeyEnv')])
  }

  async order(ids: readonly string[]): Promise<void> {
    await this.rows.offering.write((config) => {
      const offered = offeredIn(config)
      return { ...config, suppliers: ids.map(id => offered.find(provider => provider.id === id) ?? { id }) }
    })
  }

  async turn(id: string, isOn: boolean): Promise<void> {
    await this.offer(id, ({ enabled: _before, ...provider }) => ({ ...provider, ...isOn ? {} : { enabled: false } }))
    if (!isOn && this.rows.offering.read().defaultSupplier === id) await this.setDefault(undefined)
  }

  async setDefault(id: string | undefined): Promise<void> {
    await this.rows.offering.write(({ defaultSupplier: _before, ...config }) => (
      { ...config, ...id === undefined ? {} : { defaultSupplier: id } }
    ))
  }

  keyNameOf(id: string): string | undefined {
    if (id === DEEPSEEK_OWN) return textIn(this.rows.own.read(), 'apiKeyEnv') ?? DEFAULT_KEY
    return textIn(profilesIn(this.rows.others.read())[id] ?? {}, 'apiKeyEnv')
  }

  keyNames(): readonly string[] {
    const own = textIn(this.rows.own.read(), 'apiKeyEnv') ?? DEFAULT_KEY
    return [own, ...Object.values(profilesIn(this.rows.others.read())).flatMap(profile => textIn(profile, 'apiKeyEnv') ?? [])]
  }

  /** Change what is kept beside a provider; one nothing was kept of comes last, where it is listed already. */
  private async offer(id: string, change: (provider: OfferedProvider) => OfferedProvider): Promise<void> {
    const listed = (await this.read()).providers.map(provider => provider.id)
    await this.rows.offering.write((config) => {
      const offered = offeredIn(config)
      return { ...config, suppliers: listed.map((listedId) => {
        const provider = offered.find(entry => entry.id === listedId) ?? { id: listedId }
        if (listedId !== id) return provider
        const { note, ...rest } = change(provider)
        return { ...rest, ...note === undefined || note === '' ? {} : { note } }
      }) }
    })
  }

  private async own(offered: readonly OfferedProvider[]): Promise<ProviderSettings> {
    const config = this.rows.own.readWhole()
    const running = await this.rows.running(DEEPSEEK_OWN)
    const strength = textIn(config, 'reasoningEffort')
    const models = modelsIn(config).map(({ id, name, contextWindow }): ProviderModel => {
      const known = running.find(model => model.id === id)
      const held = typeof contextWindow === 'number' ? contextWindow : known?.contextWindow
      return {
        id, name: typeof name === 'string' ? name : known?.name ?? id, strengths: known?.strengths ?? ['off', 'low', 'high', 'max'],
        ...held === undefined ? {} : { contextWindow: held }, ...strength === undefined ? {} : { defaultStrength: strength },
      }
    })
    return {
      ...this.shell(DEEPSEEK_OWN, offered), name: 'DeepSeek', isFixed: true, address: textIn(config, 'baseURL') ?? DEFAULT_ADDRESS,
      key: await this.keys.stateOf(textIn(config, 'apiKeyEnv') ?? DEFAULT_KEY), models,
    }
  }

  private async other(id: string, profile: Profile, offered: readonly OfferedProvider[]): Promise<ProviderSettings> {
    const running = await this.rows.running(id)
    const written = modelsIn(profile)
    const strength = textIn(profile, 'reasoning')
    // Without a list of its own the route serves everything its catalog has.
    const served: readonly WrittenModel[] = written.length === 0 ? running.map(({ id: modelId }) => ({ id: modelId })) : written
    const models = served.map((model): ProviderModel => {
      const known = running.find(entry => entry.id === model.id)
      const strengths = inOrder(Object.keys(effortsIn(model) ?? {}))
      const offeredStrengths = strengths.length === 0 && model.reasoningEfforts !== false ? known?.strengths ?? [] : strengths
      const { name, contextWindow } = model
      const held = typeof contextWindow === 'number' ? contextWindow : known?.contextWindow
      return {
        id: model.id, name: typeof name === 'string' ? name : known?.name ?? model.id, strengths: offeredStrengths,
        ...held === undefined ? {} : { contextWindow: held },
        ...strength !== undefined && offeredStrengths.includes(strength) ? { defaultStrength: strength } : {},
      }
    })
    return {
      ...this.shell(id, offered), name: textIn(profile, 'displayName') ?? id, isFixed: false, address: textIn(profile, 'baseURL') ?? '',
      protocol: (textIn(profile, 'api') ?? DEFAULT_PROTOCOL) as Protocol, key: await this.keys.stateOf(textIn(profile, 'apiKeyEnv')), models,
    }
  }

  private shell(id: string, offered: readonly OfferedProvider[]) {
    const { note = '', enabled = true } = offered.find(provider => provider.id === id) ?? {}
    return { id, note, isOn: enabled, way: 'address', command: '', directory: '', variables: [] } as const
  }

  private async saveOwn(input: ProviderInput): Promise<void> {
    const whole = this.rows.own.readWhole()
    const before = await this.own([])
    const name = textIn(whole, 'apiKeyEnv') ?? DEFAULT_KEY
    await this.keys.keep(name, input.key, name)
    const address = input.address.trim()
    const strength = input.models.find(model => model.defaultStrength !== undefined)?.defaultStrength
    const isUntouched = JSON.stringify(input.models) === JSON.stringify(before.models)
    await this.rows.own.write(({ reasoningEffort: _strength, ...config }) => ({
      ...config, ...address === before.address ? {} : { baseURL: address }, ...strength === undefined ? {} : { reasoningEffort: strength },
      // An untouched list is not written: DeepSeek's own keeps following what the account is offered.
      ...isUntouched ? {} : { models: input.models.map(model => ownModel(model, modelsIn(whole))) },
    }))
    if (input.key.kind === 'clear') await this.keys.clear(name)
  }
}

function ownModel({ id, name, contextWindow }: ProviderModel, before: readonly WrittenModel[]): Record<string, unknown> {
  const known = before.find(model => model.id === id) ?? {}
  return { ...known, ...filled({ id, name: name.trim() === '' ? id : name.trim(), contextWindow }) }
}

/** A model as it is written: what the page does not show stays, and what only the catalog says is not written down. */
function modelProfile(model: ProviderModel, before: WrittenModel | undefined, known: RunningModel | undefined): Record<string, unknown> {
  const { id, name, contextWindow, strengths } = model
  const { name: _name, contextWindow: _window, reasoningEfforts, ...rest }: Partial<WrittenModel> = before ?? {}
  const levels = inOrder(strengths)
  const spelled = effortsIn(before)
  const isOfCatalog = reasoningEfforts === undefined && known !== undefined && isSame(levels, inOrder(known.strengths))
  const efforts = levels.length === 0 ? false : Object.fromEntries(levels.map((level) => {
    // Only `off` may go without a name of the endpoint's own.
    const plain = level === 'off' ? null : level
    return [level, spelled !== undefined && level in spelled ? spelled[level] : plain]
  }))
  return filled({
    ...rest, id, name: name.trim() === '' || name.trim() === known?.name && _name === undefined ? undefined : name.trim(),
    contextWindow: contextWindow === known?.contextWindow && _window === undefined ? undefined : contextWindow,
    reasoningEfforts: isOfCatalog ? undefined : efforts,
  })
}

function profileOf(
  input: ProviderInput, before: Profile | undefined, keyName: string | undefined, running: readonly RunningModel[],
): Profile {
  const { models: _models, modelOverrides: _overrides, reasoning: _reasoning, ...rest } = before ?? {}
  const written = modelsIn(before ?? {})
  const strength = input.models.find(model => model.defaultStrength !== undefined)?.defaultStrength
  return filled({
    ...rest, displayName: input.name.trim(), baseURL: input.address.trim(), api: input.protocol ?? DEFAULT_PROTOCOL,
    apiKeyEnv: keyName, reasoning: strength,
    models: input.models.map(model => (
      modelProfile(model, written.find(({ id }) => id === model.id), running.find(({ id }) => id === model.id))
    )),
  })
}
