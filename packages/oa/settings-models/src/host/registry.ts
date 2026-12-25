/** Every CLI of this Host with its model providers, and telling the windows of each change. */
import { once } from 'node:events'
import type { Context } from '@deepseek-ai/cordis'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { checkCommand as checkClaude } from '@openatelier/agent-claude/command-check'
import { organizations } from '@openatelier/agent-claude/organizations'
import { checkCommand as checkCodex } from '@openatelier/agent-codex/command-check'
import { signInLine } from '@openatelier/agent-directory-paseo'
import { issuesOf, placeIssues, RECLAUDE } from '../rules.ts'
import type {
  AddressCheck, CliKind, CliPlace, CliSettings, EndpointInput, LaunchCheck, ModelListing, ModelsSettings, OrganizationPlace, ProviderInput,
  ProviderIssue,  RemovalEffects, SaveResult,
} from '../types.ts'
import { fieldsOfMore, secretsIn } from '../more.ts'
import type { CliProviders } from './cli.ts'
import { DeepSeekProviders, type RunningModel } from './deepseek-cli.ts'
import { checkAddress, type Fetch, listModels } from './endpoint.ts'
import { foundCommand, isSameDirectory, isThereToRun, launchIssues, placeFaults } from './launch-check.ts'
import { Keys } from './keys.ts'
import { type PaseoCli, PaseoCliProviders } from './paseo-cli.ts'
import { type Row, rowOf } from './rows.ts'
import { Standings } from './standings.ts'

/** A CLI the application knows how to configure. */
interface Known extends Pick<CliSettings, 'id' | 'name' | 'icon'> {
  /** What its command is called; absent for the one that comes with the application. */
  readonly command?: string
  readonly providers: CliProviders
}

/** The CLIs, by the ids the agent directory lists them under. */
export class CliRegistry {
  private readonly clis: readonly Known[]
  private readonly changes = new EventTarget()
  private readonly keys: Keys
  private readonly standings: Standings
  private line: Promise<unknown> = Promise.resolve()

  /**
   * @param ctx - the plugin's context, which reaches the configuration, the keys and the model adapters.
   * @param ask - asks the network; the Host's own `fetch` goes by its proxy.
   */
  constructor(ctx: Context, private readonly ask: Fetch = fetch) {
    const row = (plugin: string): Row => rowOf(ctx.configEditor, plugin)
    const keys = this.keys = new Keys(ctx.credentials, () => new Set(this.clis.flatMap(({ providers }) => providers.keyNames())))
    this.standings = new Standings(ctx, row('@openatelier/agent-directory'))
    const running = (provider: string) => runningModels(ctx, provider)
    const paseoCli = (shown: Pick<CliSettings, 'id' | 'name' | 'icon'>, cli: PaseoCli, plugin: string): Known => (
      { ...shown, command: cli.command, providers: new PaseoCliProviders(cli, row(plugin), keys) }
    )
    this.clis = [
      { id: 'builtin:deepseek', name: 'DeepSeek', icon: 'deepseek', providers: new DeepSeekProviders({
        own: row('@deepseek-ai/dsh-llm-deepseek-api-key'), others: row('@deepseek-ai/dsh-llm-pi-ai'),
        offering: row('@openatelier/agent-directory-builtin'), running,
      }, keys) },
      paseoCli({ id: 'claude-code', name: 'Claude', icon: 'claude' }, { kind: 'claude', command: 'claude' }, '@openatelier/agent-claude'),
      paseoCli({ id: 'codex', name: 'Codex', icon: 'codex' }, { kind: 'codex', command: 'codex' }, '@openatelier/agent-codex'),
      paseoCli(
        { id: RECLAUDE, name: 'reclaude', icon: 'reclaude' }, { kind: 'claude', command: 'reclaude', isWithoutAccount: true },
        '@openatelier/agent-claude/reclaude',
      ),
    ]
    const changed = (): void => { this.changes.dispatchEvent(new Event('change')) }
    // Someone else may write the same settings, such as a hand in the file.
    ctx.on('settings/document-updated', changed)
    ctx.on('credentials/reference-updated', changed)
    ctx.on('llm/adapters-updated', changed)
    ctx.effect(() => organizations.follow(changed))
  }

  /**
   * @param signal - ends it.
   * @returns everything, now and after each change that shows.
   */
  async *follow(signal: AbortSignal): AsyncGenerator<ModelsSettings> {
    let told = ''
    while (!signal.aborted) {
      // Armed before reading, so a change meanwhile is not missed.
      const change = once(this.changes, 'change', { signal }).catch(() => undefined)
      const now = await this.read()
      const text = JSON.stringify(now)
      if (text !== told) {
        told = text
        yield now
      }
      await change
    }
  }

  /**
   * @param cliId - the CLI.
   * @param providerId - the provider; undefined to add one.
   * @param given - as the user filled it in.
   * @returns its id, or what has to be put right first.
   */
  async save(cliId: string, providerId: string | undefined, given: ProviderInput): Promise<SaveResult> {
    return this.inTurn(async () => {
      const { providers } = this.known(cliId)
      const input = await located(providers, given)
      const { providers: listed } = await providers.read()
      const before = listed.find(({ id }) => id === providerId)
      if (providerId !== undefined && before === undefined) throw new RemoteError('gateway/bad-request', 'models: there is no such provider', {})
      const issues: ProviderIssue[] = issuesOf(input, { isFixed: before?.isFixed === true, hasKey: before?.key.isStored === true })
      issues.push(...moreIssues(providers.kind, input))
      if (issues.length === 0) issues.push(...await launchIssues(input, listed.filter(({ id }) => id !== providerId)))
      if (issues.length > 0) return { kind: 'refused', issues }
      return { kind: 'saved', id: await providers.save(providerId, input) }
    })
  }

  /**
   * @param cliId - the CLI.
   * @param change - what to change of its providers.
   */
  async change(cliId: string, change: (providers: CliProviders) => Promise<void>): Promise<void> {
    await this.inTurn(() => change(this.known(cliId).providers))
  }

  /**
   * @param cliId - the CLI.
   * @param providerId - the provider to forget; the conversations on it go on naming it.
   */
  async removeProvider(cliId: string, providerId: string): Promise<void> {
    await this.inTurn(async () => {
      const { providers } = this.known(cliId)
      const { providers: listed } = await providers.read()
      await this.standings.remember(cliId, listed.filter(({ id }) => id === providerId))
      await providers.remove(providerId)
    })
  }

  /**
   * Offer a CLI to new conversations or not. One that was removed is taken back, with nothing configured.
   * @param cliId - the CLI.
   * @param isOn - whether it is offered.
   */
  async turnCli(cliId: string, isOn: boolean): Promise<void> {
    await this.inTurn(() => this.standings.set(this.known(cliId).id, isOn ? undefined : 'off'))
  }

  /**
   * @param cliId - a CLI.
   * @returns what removing it would do besides forgetting its providers.
   */
  async removalOf(cliId: string): Promise<RemovalEffects> {
    const { providers } = this.known(cliId)
    return this.standings.effects(cliId, providers.kind === 'deepseek')
  }

  /**
   * Remove a CLI: what runs is stopped, its providers and keys are forgotten, and its conversations can only be read.
   * @param cliId - the CLI.
   */
  async removeCli(cliId: string): Promise<void> {
    await this.inTurn(async () => {
      const { providers } = this.known(cliId)
      // Nothing new starts on it while the rest is under way.
      await this.standings.set(cliId, 'removed')
      await this.standings.stop(cliId, providers.kind === 'deepseek')
      const { providers: listed } = await providers.read()
      await this.standings.remember(cliId, listed.filter(({ isFixed }) => !isFixed))
      await providers.clear()
    })
  }

  /**
   * @param cliId - a CLI.
   * @param place - where it is, as the user filled it in.
   * @returns the CLI's id, or what has to be put right first.
   */
  async savePlace(cliId: string, place: CliPlace): Promise<SaveResult> {
    return this.inTurn(async () => {
      const { providers } = this.known(cliId)
      if (providers.place === undefined) throw new RemoteError('gateway/bad-request', 'models: this CLI comes with the application', {})
      const issues = placeIssues(place)
      if (issues.length === 0) issues.push(...await placeFaults(place))
      if (issues.length > 0) return { kind: 'refused', issues }
      await providers.place.save(place)
      return { kind: 'saved', id: cliId }
    })
  }

  /**
   * Start a provider's command as it is filled in, to ask it for its version and who is signed in.
   * @param cliId - the CLI.
   * @param providerId - the provider, whose stored variables are used; undefined for a new one.
   * @param input - as the user has it now.
   * @returns what it says.
   */
  async checkLaunch(cliId: string, providerId: string | undefined, input: ProviderInput): Promise<LaunchCheck> {
    const { providers } = this.known(cliId)
    if (providers.launchOf === undefined) throw new RemoteError('gateway/bad-request', 'models: this CLI comes with the application', {})
    const { line, directory, environment, places } = await providers.launchOf(providerId, input)
    if (!await isThereToRun(line[0])) return { kind: 'not-found' }
    const { way, organization = '' } = input
    const place = way === 'organization' ? await providers.organizationAt?.(organization) : undefined
    if (place?.kind === 'unknown' || place?.kind === 'revoked' || place?.kind === 'outdated') return { kind: place.kind }
    const issues = (await launchIssues(input, [])).filter(({ field }) => field === 'directory')
    if (issues.length > 0) return { kind: 'refused', issues }
    if (place?.kind === 'found' && !await isSameDirectory(place.directory, directory)) return { kind: 'elsewhere' }
    const isClaude = providers.kind === 'claude'
    const { version = '', problem } = isClaude
      ? await checkClaude(providerId ?? 'new', line, environment, directory) : await checkCodex(line, environment)
    if (problem === undefined) return { kind: 'runs', version }
    if (problem !== 'signed-out') return { kind: problem === 'directory-mismatch' ? 'elsewhere' : 'silent' }
    const signIn = { command: line[0], arguments: isClaude ? ['auth', 'login'] : ['login'], places: {} }
    return { kind: 'signed-out', signIn: signInLine(signIn, { places, command: line }) }
  }

  /**
   * @param cliId - the CLI.
   * @param code - an organization's code.
   * @returns where the CLI keeps it, or why there is none.
   */
  async findOrganization(cliId: string, code: string): Promise<OrganizationPlace> {
    const { providers } = this.known(cliId)
    if (providers.organizationAt === undefined) throw new RemoteError('gateway/bad-request', 'models: this CLI has no organizations', {})
    return providers.organizationAt(code)
  }

  /**
   * @param cliId - the CLI whose proxy is taken.
   * @param address - an address as it is filled in.
   * @returns whether it answers this Host.
   */
  async checkAddress(cliId: string, address: string): Promise<AddressCheck> {
    return checkAddress(address, await this.askFor(cliId))
  }

  /**
   * @param cliId - the CLI.
   * @param providerId - the provider whose stored key may be used.
   * @param endpoint - the endpoint as it is filled in.
   * @returns the models it lists.
   */
  async listModels(cliId: string, providerId: string | undefined, { address, protocol, key }: EndpointInput): Promise<ModelListing> {
    const { providers } = this.known(cliId)
    const isStored = key.kind === 'keep' && providerId !== undefined
    const stored = isStored ? await this.keys.read(providers.keyNameOf(providerId)) : undefined
    return listModels({ kind: providers.kind, address, protocol, key: key.kind === 'set' ? key.value.trim() : stored }, await this.askFor(cliId))
  }

  /** The network as the CLI reaches it: through its own proxy when it has one, else as the Host does. */
  private async askFor(cliId: string): Promise<Fetch> {
    const proxy = await this.known(cliId).providers.place?.proxy()
    if (proxy === undefined || proxy === '') return this.ask
    const { fetch: ask, ProxyAgent } = await import('undici')
    const dispatcher = new ProxyAgent(proxy)
    // The two libraries declare the same types apart.
    return (address, init) => ask(address, { ...init as object, dispatcher }) as never
  }

  /** One change after another: each reads what the one before wrote. */
  private inTurn<Result>(run: () => Promise<Result>): Promise<Result> {
    const result = this.line.then(run).finally(() => { this.changes.dispatchEvent(new Event('change')) })
    this.line = result.catch(() => undefined)
    return result
  }

  private known(cliId: string): Known {
    const found = this.clis.find(({ id }) => id === cliId)
    if (found === undefined) throw new RemoteError('gateway/bad-request', 'models: there is no such CLI', {})
    return found
  }

  private async read(): Promise<ModelsSettings> {
    const clis = await Promise.all(this.clis.map(async ({ providers, command, ...cli }) => {
      const standing = this.standings.of(cli.id)
      const found = command === undefined ? undefined : await foundCommand(command)
      const written = await providers.place?.read()
      const automatic = found === undefined ? {} : { found }
      const place = written === undefined ? {} : { place: { ...written, ...automatic } }
      return {
        ...cli, kind: providers.kind, ...standing === undefined ? {} : { standing }, ...await providers.read(),
        ...place,
      }
    }))
    return { clis }
  }
}

/** An organization is kept in the folder its CLI has it in, whatever was filled in: a conversation is looked for there. */
async function located(providers: CliProviders, input: ProviderInput): Promise<ProviderInput> {
  const { way, organization = '' } = input
  const place = way === 'organization' ? await providers.organizationAt?.(organization) : undefined
  return place?.kind === 'found' ? { ...input, directory: place.directory } : input
}

/** The page tells which line it is; a key may not get into a configuration file whatever the page does. */
function moreIssues(kind: CliKind, { more, models }: ProviderInput): ProviderIssue[] {
  try {
    const parts = [more, ...models.map(model => model.more)].map(text => fieldsOfMore(kind, text))
    return parts.some(part => secretsIn(part).length > 0) ? [{ field: 'file', fault: 'secret' }] : []
  } catch {
    // Not of the form the CLI's file has.
    return [{ field: 'file', fault: 'malformed' }]
  }
}

/** A route that cannot list its models is still there to be changed. */
async function runningModels({ llm, logger }: Context, provider: string): Promise<RunningModel[]> {
  if (!llm.listProviders().some(({ id }) => id === provider)) return []
  try {
    const models = await llm.listModels(provider)
    return await Promise.all(models.map(async ({ id, name }) => {
      const { context, reasoning } = await llm.resolveModelInfo(provider, id)
      return {
        id, name, strengths: reasoning?.efforts.map(effort => effort.id) ?? [],
        ...context === undefined ? {} : { contextWindow: context.contextWindow },
        ...reasoning?.defaultEffort === undefined ? {} : { defaultStrength: reasoning.defaultEffort },
      }
    }))
  } catch (error) {
    logger.warn('settings-models: %s did not list its models (%s)', provider, error instanceof Error ? error.name : typeof error)
    return []
  }
}
