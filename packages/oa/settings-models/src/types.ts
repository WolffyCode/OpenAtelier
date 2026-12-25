/**
 * What the Models & CLI page and its Host half say to each other.
 * @module @openatelier/settings-models/types
 */

import type { KeyVariable, ModelAliases } from '@openatelier/agent-claude/settings-file'

/** What a CLI is underneath, which settles what its model providers can be and which settings they have. */
export type CliKind = 'deepseek' | 'claude' | 'codex'

/**
 * What a model provider runs on: the CLI's own sign-in, an address with a key, another command that starts the CLI, or an
 * organization, which has a sign-in of its own in a folder of its own and is started by the CLI's one command.
 */
export type ProviderWay = 'own' | 'address' | 'command' | 'organization'

/** A protocol a model provider of DeepSeek's agent speaks. */
export type Protocol = 'openai-completions' | 'openai-responses' | 'anthropic-messages' | 'google-generative-ai'

/** One model of a provider. */
export interface ProviderModel {
  /** The name the endpoint takes. */
  readonly id: string
  /** The name shown in conversations; the id when empty. */
  readonly name: string
  /** Tokens a conversation on it may hold; left to the CLI when absent. */
  readonly contextWindow?: number
  /** The levels offered, from the least to the most, by the CLI's own names. */
  readonly strengths: readonly string[]
  /** The level a new conversation starts with; left to the CLI when absent. */
  readonly defaultStrength?: string
  /** DeepSeek's agent: what the endpoint is sent for the levels it calls otherwise. */
  readonly spellings?: Readonly<Record<string, string>>
  /** DeepSeek's agent: what its settings have of the model besides, a JSON object. */
  readonly more?: string
}

/** A variable a CLI starts with. */
export interface ProviderVariable {
  readonly name: string
  /** Its value; the masked one when it is secret and stored. */
  readonly value: string
  /** It is stored as a key is, and only ever shown masked. */
  readonly isStored: boolean
}

/** A key as the page may know it. */
export interface KeyState {
  readonly isStored: boolean
  /** Its first and last characters. */
  readonly preview?: string
}

/** One model provider of a CLI. */
export interface ProviderSettings {
  readonly id: string
  readonly name: string
  readonly note: string
  readonly way: ProviderWay
  /** New conversations are offered it. */
  readonly isOn: boolean
  /** It comes with the CLI and can be neither copied nor removed. */
  readonly isFixed: boolean
  readonly address: string
  /** Only for DeepSeek's agent. */
  readonly protocol?: Protocol
  readonly key: KeyState
  /** The command with its arguments, as typed in a terminal. */
  readonly command: string
  /** Where the command, or the organization, keeps its sign-in and settings. */
  readonly directory: string
  /** The code of an organization; absent for any other provider. */
  readonly organization?: string
  readonly variables: readonly ProviderVariable[]
  /** Claude by an address: the model for the ones Claude Code names itself; the first one when absent. */
  readonly fallbackModel?: string
  /** Claude by an address: the models for the names of Anthropic's families, where they are not left to the ones above. */
  readonly aliases?: ModelAliases
  /** Claude by an address: the variable its key goes in; the usual one when absent. */
  readonly keyVariable?: KeyVariable
  /** What its settings file has besides, as text of the form the file has. It holds no key. */
  readonly more?: string
  /** The ones offered, the default first. Empty for the own account while all the CLI reports are offered. */
  readonly models: readonly ProviderModel[]
  /** It cannot be used as it is written, in words for the log. */
  readonly fault?: string
}

/** Where a CLI is on the Host and what it starts with, for every provider of it. */
export interface CliPlace {
  /** Path of its command; empty while it is looked for. */
  readonly command: string
  /** Empty for none. */
  readonly proxy: string
  /** Its other settings folder; empty for its usual one. Only Claude has another. */
  readonly directory: string
  readonly variables: readonly ProviderVariable[]
}

/** What the page shows of one CLI's settings. Whether it runs and is signed in is the agent directory's to say. */
export interface CliSettings {
  /** The id the agent directory lists it under. */
  readonly id: string
  readonly name: string
  readonly icon?: string
  readonly kind: CliKind
  /** Absent for DeepSeek's agent, which comes with the application. */
  readonly place?: CliPlace & {
    /** Where its command is found without being told; absent when it is not. */
    readonly found?: string
  }
  /** Absent for one that is offered. */
  readonly standing?: CliStanding
  /** In the order conversations list them. */
  readonly providers: readonly ProviderSettings[]
  /** The provider new conversations start on; the one used last when absent. */
  readonly defaultProviderId?: string
}

/** What the user did with a CLI: turned off, new conversations are not offered it; removed, its old ones can only be read. */
export type CliStanding = 'off' | 'removed'

/** What removing a CLI does besides forgetting its providers. */
export interface RemovalEffects {
  /** Conversations that run now and are stopped. */
  readonly running: number
  /** Conversations that can only be read from then on. */
  readonly conversations: number
  /** Scheduled tasks that are paused. */
  readonly tasks: number
}

/** Everything the page shows. */
export interface ModelsSettings {
  readonly clis: readonly CliSettings[]
}

/** What to do with a stored key when a provider is saved. */
export type KeyChange = { readonly kind: 'keep' } | { readonly kind: 'clear' } | { readonly kind: 'set'; readonly value: string }

/** A provider as the user filled it in. */
export interface ProviderInput extends Omit<ProviderSettings, 'id' | 'key' | 'isOn' | 'isFixed' | 'fault'> {
  readonly key: KeyChange
}

/** A field of a provider that cannot be saved as it is. */
export type ProviderField = 'proxy' | 'organization' | 'name' | 'address' | 'key' | 'command' | 'directory' | 'variables' | 'models' | 'model-id' | 'context' | 'file'

/** Why it cannot. */
export type ProviderFault = 'missing' | 'malformed' | 'taken' | 'not-found' | 'secret'

/** One thing to put right before a provider can be saved. */
export interface ProviderIssue {
  readonly field: ProviderField
  readonly fault: ProviderFault
  /** Which model or variable it is about. */
  readonly index?: number
}

/** What became of saving a provider. */
export type SaveResult = { readonly kind: 'saved'; readonly id: string } | { readonly kind: 'refused'; readonly issues: readonly ProviderIssue[] }

/**
 * Where reclaude keeps an organization. `found`: in `directory`, from `~/`. `unknown`: it has none of that code. `revoked`: this
 * computer may no longer use it. `outdated`: this reclaude cannot be started on one organization. `unsure`: it did not say.
 */
export type OrganizationPlace =
  | { readonly kind: 'found'; readonly directory: string }
  | { readonly kind: 'unknown' | 'revoked' | 'outdated' | 'unsure' }

/** What came of starting a provider's command to ask it about itself. No message is sent. */
export type LaunchCheck =
  | { readonly kind: 'runs'; readonly version: string }
  /** `signIn` is the line that signs in, for the user to submit in a terminal. */
  | { readonly kind: 'signed-out'; readonly signIn: string }
  /**
   * `not-found`: there is no such command. `elsewhere`: it uses another folder. `silent`: it did not answer as the CLI does.
   * `unknown`, `revoked` and `outdated` are what reclaude says of an organization ({@link OrganizationPlace}).
   */
  | { readonly kind: 'not-found' | 'elsewhere' | 'silent' | 'unknown' | 'revoked' | 'outdated' }
  | { readonly kind: 'refused'; readonly issues: readonly ProviderIssue[] }

/** An endpoint as it is filled in, saved or not. */
export interface EndpointInput {
  readonly address: string
  /** Only for DeepSeek's agent. */
  readonly protocol?: Protocol
  /** `keep` stands for the key stored for the provider. */
  readonly key: KeyChange
}

/** What came of asking an address for anything. */
export type AddressCheck =
  | { readonly kind: 'reached'; readonly milliseconds: number }
  | { readonly kind: 'malformed' | 'no-such-host' | 'timed-out' | 'unreachable' }

/** The models an endpoint lists. */
export interface ModelListing {
  /** Their ids, as the endpoint gives them; empty when it does not say. */
  readonly ids: readonly string[]
}
