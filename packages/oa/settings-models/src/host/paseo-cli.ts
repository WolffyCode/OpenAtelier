/** The providers of Claude Code, Codex and reclaude, which their own plugins keep as `suppliers`, `official` and `defaultSupplier`. */
import { userInfo } from 'node:os'
import { commandLine, type ConnectionVariable, type OwnAccountConfig, type PlaceConfig } from '@openatelier/agent-directory-paseo'
import type { SupplierConfig } from '@openatelier/agent-claude'
import { organizationLine, organizations, organizationSignIn } from '@openatelier/agent-claude/organizations'
import type { OrganizationConfig } from '@openatelier/agent-claude/reclaude'
import { directoryVariable, keyVariables } from '@openatelier/agent-claude/settings-file'
import { homeVariable } from '@openatelier/agent-codex/settings-file'
import { fieldsOfMore, isFields, moreOf, withoutSecrets } from '../more.ts'
import { inOrder, isSecretName, lineOf, OWN_ACCOUNT, PROXY_VARIABLE, wordsOf } from '../rules.ts'
import type { CliKind, CliPlace, OrganizationPlace, ProviderInput, ProviderModel, ProviderSettings, ProviderVariable } from '../types.ts'
import { type CliProviders, type Launch, newId, type ProviderList, sorted } from './cli.ts'
import type { Keys } from './keys.ts'
import { expanded } from './launch-check.ts'
import type { Row, RowConfig } from './rows.ts'

/** A connection as it is written. Codex's have the same fields, without the ones only Claude Code knows. */
type Written = Partial<SupplierConfig & Pick<OrganizationConfig, 'organization' | 'directory'>>
type WrittenModel = SupplierConfig['models'][number]

const KEEP = { kind: 'keep' } as const
/** An address may have the password of the proxy in it. */
const PASSWORD_IN_ADDRESS = /:\/\/[^/@]*:[^/@]+@/

function placeIn({ place }: RowConfig): PlaceConfig {
  return place ?? {}
}

function suppliersIn({ suppliers }: RowConfig): Written[] {
  return (suppliers ?? []) as Written[]
}

function officialIn({ official }: RowConfig): OwnAccountConfig {
  return official ?? {}
}

function wayOf({ launch, organization }: Written): ProviderSettings['way'] {
  if (organization !== undefined) return 'organization'
  return launch === undefined ? 'address' : 'command'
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

/** Codex's settings stay the text the user wrote. Claude Code's forbidden tools have a field of their own. */
function writtenMore(kind: CliKind, more: string | undefined): Pick<Written, 'settings' | 'disallowedTools'> {
  if (kind === 'codex') return more === undefined || more.trim() === '' ? {} : { settings: more }
  const { permissions, ...rest } = fieldsOfMore(kind, more)
  const { deny, ...rules } = isFields(permissions) ? permissions : {}
  const isList = Array.isArray(deny) && deny.every(tool => typeof tool === 'string')
  const kept = { ...rules, ...isList || deny === undefined ? {} : { deny } }
  const settings = moreOf({ ...rest, ...Object.keys(kept).length === 0 ? {} : { permissions: kept } })
  return { ...settings === undefined ? {} : { settings }, ...isList && deny.length > 0 ? { disallowedTools: deny } : {} }
}

/** The same the other way, for the page. */
function shownMore(kind: CliKind, { settings, disallowedTools = [] }: Pick<Written, 'settings' | 'disallowedTools'>): string | undefined {
  const text = withoutSecrets(kind, settings)
  if (kind === 'codex' || disallowedTools.length === 0) return text
  const { permissions, ...rest } = fieldsOfMore(kind, text)
  return moreOf({ ...rest, permissions: { ...isFields(permissions) ? permissions : {}, deny: disallowedTools } })
}

function turned({ enabled: _enabled, ...written }: Written, isOn: boolean): Written {
  return isOn ? written : { ...written, enabled: false }
}

/** Which CLI the providers are of. */
export interface PaseoCli {
  readonly kind: CliKind
  /** Its command, as it is looked for. */
  readonly command: string
  /** It runs on what the user adds alone. */
  readonly isWithoutAccount?: true
}

/** Claude Code's, Codex's or reclaude's providers. */
export class PaseoCliProviders implements CliProviders {
  readonly kind: CliKind

  /**
   * @param cli - which it is.
   * @param row - its plugin's configuration.
   * @param keys - where the keys are stored.
   */
  constructor(private readonly cli: PaseoCli, private readonly row: Row, private readonly keys: Keys) {
    this.kind = cli.kind
  }

  async read(): Promise<ProviderList> {
    const config = this.row.read()
    const official = officialIn(config)
    const others = await Promise.all(suppliersIn(config).map(async (written, index) => this.settingsOf(written, index)))
    const { defaultSupplier } = config
    const own = this.cli.isWithoutAccount ? [] : [await this.ownAccount(official)]
    return {
      providers: others.toSpliced(official.position ?? 0, 0, ...own),
      ...typeof defaultSupplier === 'string' ? { defaultProviderId: defaultSupplier } : {},
    }
  }

  async save(id: string | undefined, input: ProviderInput): Promise<string> {
    if (id === OWN_ACCOUNT) {
      const official = officialIn(this.row.read())
      const environment = await this.storeVariables(official.environment, input.variables, `${this.kind} own`)
      const { settings } = writtenMore(this.kind, input.more)
      await this.row.write((config) => {
        const { models: _models, environment: _environment, settings: _settings, ...rest } = officialIn(config)
        return { ...config, official: {
          ...rest, ...input.models.length === 0 ? {} : { models: input.models.map(ownModel) },
          ...environment.length === 0 ? {} : { environment }, ...settings === undefined ? {} : { settings },
        } }
      })
      await this.keys.forget(namesIn(official))
      return id
    }
    const before = suppliersIn(this.row.read()).find(written => written.id === id)
    // Ids get into logs, where an organization is not to be told by its code or name.
    const own = id ?? newId(input.way === 'organization' ? input.way : input.name)
    const isAddress = input.way === 'address'
    const keyName = isAddress ? await this.keys.keep(before?.credential, input.key, `${this.kind} ${own}`) : undefined
    const variables = await this.storeVariables(before?.environment, input.variables, own)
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

  /** Where the CLI is, with the proxy told apart from the other variables. */
  readonly place = {
    read: async (): Promise<CliPlace> => {
      const { command = '', directory = '', environment } = placeIn(this.row.read())
      const variables = await this.shownVariables(environment)
      return {
        command, directory, proxy: variables.find(({ name }) => name === PROXY_VARIABLE)?.value ?? '',
        variables: variables.filter(({ name }) => name !== PROXY_VARIABLE),
      }
    },
    proxy: async (): Promise<string | undefined> => {
      const written = placeIn(this.row.read()).environment?.find(({ name }) => name === PROXY_VARIABLE)
      return written?.credential === undefined ? written?.value : this.keys.read(written.credential)
    },
    save: async ({ command, directory, proxy, variables }: CliPlace): Promise<void> => {
      const before = placeIn(this.row.read())
      const shown = (await this.shownVariables(before.environment)).find(({ name }) => name === PROXY_VARIABLE)
      const typed: ProviderVariable = { name: PROXY_VARIABLE, value: proxy.trim(), isStored: false }
      const kept = shown?.value === proxy ? shown : typed
      const all = [...proxy === '' ? [] : [kept], ...variables]
      const environment = await this.storeVariables(before.environment, all, `${this.kind} place`)
      const place: PlaceConfig = {
        ...command.trim() === '' ? {} : { command: command.trim() }, ...directory.trim() === '' ? {} : { directory: directory.trim() },
        ...environment.length === 0 ? {} : { environment },
      }
      await this.row.write(({ place: _before, ...config }) => ({ ...config, ...Object.keys(place).length === 0 ? {} : { place } }))
      await this.keys.forget(namesIn(before))
    },
  }

  async clear(): Promise<void> {
    const names = this.keyNames()
    await this.row.write(({ suppliers: _suppliers, official: _official, defaultSupplier: _default, place: _place, ...config }) => config)
    await this.keys.forget(names)
  }

  async order(ids: readonly string[]): Promise<void> {
    await this.row.write(config => ({
      ...config, suppliers: sorted(suppliersIn(config), ids, ({ id }) => id),
      ...this.cli.isWithoutAccount ? {} : { official: { ...officialIn(config), position: Math.max(0, ids.indexOf(OWN_ACCOUNT)) } },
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

  async launchOf(id: string | undefined, input: ProviderInput): Promise<Launch> {
    const config = this.row.read()
    const { environment: shared = [] } = placeIn(config)
    const known = suppliersIn(config).find(written => written.id === id)?.environment ?? []
    const { organization = '' } = input
    const [command = '', ...rest] = input.way === 'organization' ? organizationLine(this.command, organization) : wordsOf(input.command) ?? []
    const directory = expanded(input.directory.trim())
    const places = { [this.kind === 'claude' ? directoryVariable : homeVariable]: directory }
    const typed = input.variables.map(({ name, value, isStored }): ConnectionVariable => (
      isStored ? known.find(variable => variable.name === name) ?? { name } : { name, value }
    ))
    return {
      line: [expanded(command), ...rest], directory, places,
      environment: { USER: userInfo().username, ...await this.valuesOf([...shared, ...typed]), ...places },
    }
  }

  /** The command of the CLI itself, a path or its name. */
  private get command(): string {
    const { command = this.cli.command } = placeIn(this.row.read())
    return expanded(command)
  }

  async organizationAt(code: string): Promise<OrganizationPlace> {
    const answer = this.cli.isWithoutAccount ? await organizations.look(this.command, code) : { kind: 'unsure' as const }
    if (answer.kind !== 'unknown' && answer.kind !== 'revoked') return answer
    return { kind: answer.kind, signIn: commandLine(organizationSignIn(this.command, code)) }
  }

  organizationDirectory(code: string): string | undefined {
    return organizations.directoryOf(this.command, code)
  }

  /** Where an organization is: what is written may be another folder by now, as reclaude goes by its own. */
  private directoryOf({ organization, directory = '' }: Written): string {
    return organization === undefined ? directory : this.organizationDirectory(organization) ?? directory
  }

  private async valuesOf(variables: readonly ConnectionVariable[]): Promise<Record<string, string>> {
    const pairs = await Promise.all(variables.map(async ({ name, value, credential }) => (
      [name, credential === undefined ? value : await this.keys.read(credential)] as const
    )))
    return Object.fromEntries(pairs.filter((pair): pair is [string, string] => pair[1] !== undefined))
  }

  keyNameOf(id: string): string | undefined {
    return suppliersIn(this.row.read()).find(written => written.id === id)?.credential
  }

  keyNames(): readonly string[] {
    const config = this.row.read()
    return [placeIn(config), officialIn(config), ...suppliersIn(config)].flatMap(namesIn)
  }

  private async ownAccount({ enabled = false, models = [], environment, settings }: OwnAccountConfig): Promise<ProviderSettings> {
    const more = withoutSecrets(this.kind, settings)
    return {
      id: OWN_ACCOUNT, name: '', note: '', way: 'own', isOn: enabled, isFixed: true, address: '', key: { isStored: false },
      command: '', directory: '', variables: await this.shownVariables(environment), ...more === undefined ? {} : { more }, models: models.map(({ id, label = '', strengths = [], defaultStrength }) => ({
        id, name: label, strengths, ...defaultStrength === undefined ? {} : { defaultStrength },
      })),
    }
  }

  private async settingsOf(written: Written, index: number): Promise<ProviderSettings> {
    const { organization } = written
    const way = wayOf(written)
    const { id, label, note = '', enabled = true, baseUrl = '', credential, launch, models, fallbackModel, aliases, keyVariable } = written
    const more = shownMore(this.kind, written)
    return {
      // The same stand-in the adapter gives one without a name of its own, so the page can remove it.
      id: id ?? `unnamed-${String(index + 1)}`, name: label ?? id ?? '', note, way, isOn: enabled, isFixed: false,
      address: baseUrl, key: await this.keys.stateOf(credential),
      command: launch === undefined ? '' : lineOf([launch.command, ...launch.arguments ?? []]), directory: launch?.configDirectory ?? this.directoryOf(written),
      ...organization === undefined ? {} : { organization },
      variables: await this.shownVariables(written.environment), models: Array.isArray(models) ? models.map(modelOf) : [],
      ...fallbackModel === undefined ? {} : { fallbackModel }, ...aliases === undefined ? {} : { aliases },
      ...keyVariable === undefined ? {} : { keyVariable }, ...more === undefined ? {} : { more },
    }
  }

  private shownVariables(environment: readonly ConnectionVariable[] = []): Promise<ProviderVariable[]> {
    return Promise.all(environment.map(async ({ name, value = '', credential }) => ({
      name, value: credential === undefined ? value : (await this.keys.stateOf(credential)).preview ?? '', isStored: credential !== undefined,
    })))
  }

  private written(id: string, input: ProviderInput, { before, keyName, variables }: Kept): Written {
    const [command = '', ...args] = wordsOf(input.command) ?? []
    const {
      launch: _launch, baseUrl: _address, credential: _key, keyVariable: _variable, note: _note, fallbackModel: _fallback,
      aliases: _aliases, environment: _environment, settings: _settings, disallowedTools: _tools,
      organization: _organization, directory: _directory, ...rest
    } = before ?? {}
    const { organization = '' } = input
    const shell = {
      ...rest, id, label: input.name.trim() || organization, ...input.note.trim() === '' ? {} : { note: input.note.trim() },
      models: input.models.map(model => writtenModel(model, before?.models ?? [])),
      ...variables.length === 0 ? {} : { environment: [...variables] },
      ...writtenMore(this.kind, input.more),
    }
    if (input.way === 'command') {
      return { ...shell, launch: { command, ...args.length === 0 ? {} : { arguments: args }, configDirectory: input.directory.trim() } }
    }
    if (input.way === 'organization') return { ...shell, organization, directory: input.directory.trim() }
    const { aliases = {}, keyVariable, fallbackModel = '' } = this.kind === 'claude' ? input : {}
    return {
      ...shell, baseUrl: input.address.trim(), ...keyName === undefined ? {} : { credential: keyName },
      ...fallbackModel.trim() === '' ? {} : { fallbackModel: fallbackModel.trim() }, ...Object.keys(aliases).length === 0 ? {} : { aliases },
      ...keyVariable === undefined || keyVariable === keyVariables[0] ? {} : { keyVariable },
    }
  }

  /** A secret variable the user did not touch keeps its key; a new value of it replaces that. */
  private async storeVariables(
    known: readonly ConnectionVariable[] = [], variables: readonly ProviderVariable[], owner: string,
  ): Promise<ConnectionVariable[]> {
    return Promise.all(variables.map(async ({ name, value, isStored }) => {
      const stored = known.find(variable => variable.name === name)?.credential
      if (isStored && stored !== undefined) return { name, credential: stored }
      if (!isSecretName(name) && !PASSWORD_IN_ADDRESS.test(value)) return { name, value }
      const credential = await this.keys.keep(stored, value === '' ? KEEP : { kind: 'set', value }, `${owner} ${name}`)
      return credential === undefined ? { name, value } : { name, credential }
    }))
  }
}

/** What goes over from the provider before, and what was just stored. */
interface Kept {
  readonly before: Written | undefined
  readonly keyName: string | undefined
  readonly variables: readonly ConnectionVariable[]
}

function namesIn(written: Pick<Written, 'credential' | 'environment'> | undefined): string[] {
  const { credential: key, environment = [] } = written ?? {}
  return [key, ...environment.map(({ credential }) => credential)].filter(name => name !== undefined)
}

function ownModel({ id, name, strengths, defaultStrength }: ProviderModel): NonNullable<OwnAccountConfig['models']>[number] {
  return { id, ...name.trim() === '' ? {} : { label: name.trim() }, strengths: inOrder(strengths), ...defaultStrength === undefined ? {} : { defaultStrength } }
}
