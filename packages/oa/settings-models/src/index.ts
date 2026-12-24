/**
 * Host half of the Models & CLI page: reads and changes the model providers of every CLI, where each keeps them.
 * @module @openatelier/settings-models
 */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-config-editor'
import type {} from '@deepseek-ai/dsh-credentials'
import type {} from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-settings'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type {} from '@openatelier/agent-directory'
import type { HostId } from '@openatelier/agent-contracts/public'
import { CliRegistry } from './host/registry.ts'
import type { AddressCheck, EndpointInput, ModelListing, ModelsSettings, ProviderInput, SaveResult } from './types.ts'

export type * from './types.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** The model providers of this Host's CLIs. */
    oaModels: ModelsService
  }
}

/** The settings of the CLIs as windows reach them. */
export default class ModelsService extends TypertRemoteService {
  static inject = ['configEditor', 'credentials', 'llm', 'oaHostSource']

  private readonly registry: CliRegistry

  /** @param ctx - deployment context. */
  constructor(ctx: Context) {
    super(ctx, 'oaModels')
    this.registry = new CliRegistry(ctx)
  }

  /**
   * Follow the CLIs and their providers.
   * @param hostId - the Host.
   * @param signal - ends it.
   * @returns everything, now and after each change.
   */
  @Remote({ mode: 'stream' })
  follow(hostId: HostId, signal: AbortSignal): AsyncIterable<ModelsSettings> {
    return this.of(hostId).follow(signal)
  }

  /**
   * Add a provider or change one.
   * @param hostId - the Host.
   * @param cliId - its CLI.
   * @param providerId - the provider; null to add one.
   * @param input - as the user filled it in. The key in it is stored and never told again.
   * @returns its id, or what has to be put right first.
   */
  @Remote
  save(hostId: HostId, cliId: string, providerId: string | null, input: ProviderInput): Promise<SaveResult> {
    return this.of(hostId).save(cliId, providerId ?? undefined, input)
  }

  /**
   * Forget a provider, and its key when nothing else has that.
   * @param hostId - the Host.
   * @param cliId - its CLI.
   * @param providerId - the provider.
   */
  @Remote
  async removeProvider(hostId: HostId, cliId: string, providerId: string): Promise<void> {
    await this.of(hostId).change(cliId, providers => providers.remove(providerId))
  }

  /**
   * Put the providers of a CLI in an order.
   * @param hostId - the Host.
   * @param cliId - the CLI.
   * @param providerIds - all of them.
   */
  @Remote
  async order(hostId: HostId, cliId: string, providerIds: readonly string[]): Promise<void> {
    await this.of(hostId).change(cliId, providers => providers.order(providerIds))
  }

  /**
   * Offer a provider to new conversations or not.
   * @param hostId - the Host.
   * @param cliId - its CLI.
   * @param providerId - the provider.
   * @param isOn - whether it is offered.
   */
  @Remote
  async turn(hostId: HostId, cliId: string, providerId: string, isOn: boolean): Promise<void> {
    await this.of(hostId).change(cliId, providers => providers.turn(providerId, isOn))
  }

  /**
   * Choose the provider new conversations start on.
   * @param hostId - the Host.
   * @param cliId - the CLI.
   * @param providerId - the provider; null for the one used last.
   */
  @Remote
  async setDefault(hostId: HostId, cliId: string, providerId: string | null): Promise<void> {
    await this.of(hostId).change(cliId, providers => providers.setDefault(providerId ?? undefined))
  }

  /**
   * Ask an address for anything, from this Host. Neither a key nor a model is tried.
   * @param hostId - the Host.
   * @param address - the address.
   * @returns whether it answers.
   */
  @Remote
  checkAddress(hostId: HostId, address: string): Promise<AddressCheck> {
    return this.of(hostId).checkAddress(address)
  }

  /**
   * Ask an endpoint which models it has. Nothing of it is kept.
   * @param hostId - the Host.
   * @param cliId - the CLI.
   * @param providerId - the provider whose stored key may be used; null for a new one.
   * @param endpoint - the endpoint as it is filled in.
   * @returns the ids; none when it does not say.
   */
  @Remote
  listModels(hostId: HostId, cliId: string, providerId: string | null, endpoint: EndpointInput): Promise<ModelListing> {
    return this.of(hostId).listModels(cliId, providerId ?? undefined, endpoint)
  }

  private of(hostId: HostId): CliRegistry {
    if (this.ctx.oaHostSource.local().id !== hostId) throw new RemoteError('gateway/bad-request', 'models: there is no such Host', {})
    return this.registry
  }
}
