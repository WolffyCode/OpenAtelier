/** Every CLI of this Host with its model providers, and telling the windows of each change. */
import { once } from 'node:events'
import type { Context } from '@deepseek-ai/cordis'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { issuesOf } from '../rules.ts'
import type { CliSettings, ModelsSettings, ProviderInput, ProviderIssue, SaveResult } from '../types.ts'
import type { CliProviders } from './cli.ts'
import { DeepSeekProviders, type RunningModel } from './deepseek-cli.ts'
import { launchIssues } from './launch-check.ts'
import { Keys } from './keys.ts'
import { PaseoCliProviders } from './paseo-cli.ts'
import { type Row, rowOf } from './rows.ts'

/** A CLI the application knows how to configure. */
interface Known extends Pick<CliSettings, 'id' | 'name' | 'icon'> {
  readonly providers: CliProviders
}

/** The CLIs, by the ids the agent directory lists them under. */
export class CliRegistry {
  private readonly clis: readonly Known[]
  private readonly changes = new EventTarget()
  private line: Promise<unknown> = Promise.resolve()

  /** @param ctx - the plugin's context, which reaches the configuration, the keys and the model adapters. */
  constructor(ctx: Context) {
    const row = (plugin: string): Row => rowOf(ctx.configEditor, plugin)
    const keys = new Keys(ctx.credentials, () => new Set(this.clis.flatMap(({ providers }) => providers.keyNames())))
    const running = (provider: string) => runningModels(ctx, provider)
    this.clis = [
      { id: 'builtin:deepseek', name: 'DeepSeek', icon: 'deepseek', providers: new DeepSeekProviders({
        own: row('@deepseek-ai/dsh-llm-deepseek-api-key'), others: row('@deepseek-ai/dsh-llm-pi-ai'),
        offering: row('@openatelier/agent-directory-builtin'), running,
      }, keys) },
      { id: 'claude-code', name: 'Claude', icon: 'claude', providers: new PaseoCliProviders('claude', row('@openatelier/agent-claude'), keys) },
      { id: 'codex', name: 'Codex', icon: 'codex', providers: new PaseoCliProviders('codex', row('@openatelier/agent-codex'), keys) },
    ]
    const changed = (): void => { this.changes.dispatchEvent(new Event('change')) }
    // Someone else may write the same settings, such as a hand in the file.
    ctx.on('settings/document-updated', changed)
    ctx.on('credentials/reference-updated', changed)
    ctx.on('llm/adapters-updated', changed)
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
   * @param input - as the user filled it in.
   * @returns its id, or what has to be put right first.
   */
  async save(cliId: string, providerId: string | undefined, input: ProviderInput): Promise<SaveResult> {
    return this.inTurn(async () => {
      const { providers } = this.known(cliId)
      const { providers: listed } = await providers.read()
      const before = listed.find(({ id }) => id === providerId)
      if (providerId !== undefined && before === undefined) throw new RemoteError('gateway/bad-request', 'models: there is no such provider', {})
      const issues: ProviderIssue[] = issuesOf(input, { isFixed: before?.isFixed === true, hasKey: before?.key.isStored === true })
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
    const clis = await Promise.all(this.clis.map(async ({ providers, ...cli }) => (
      { ...cli, kind: providers.kind, ...await providers.read() }
    )))
    return { clis }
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
