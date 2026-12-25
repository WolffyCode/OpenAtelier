/**
 * reclaude as an agent of its own: a launcher of Claude Code that keeps every organization in a configuration directory of
 * its own. Its connections are the user's organizations; there is no account besides them, and nothing is started without
 * naming one, which would run on whatever reclaude has as its default. The daemon has it as a provider derived from
 * Claude's, so its Sessions are never taken for Claude's.
 * @module @openatelier/agent-claude/reclaude
 */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-credentials'
import { brandString } from '@deepseek-ai/dsh-brand'
import z from '@deepseek-ai/schemastery'
import type { AgentId, ConnectionObstacle } from '@openatelier/agent-contracts/public'
import {
  commandLine, configured, type ConnectionConfig, connectionFields, Connections, type ConnectionsConfig, connectionsFields,
  expandedPath, findCommand, type KeyStore, type PaseoAgents, type PlaceConfig,
} from '@openatelier/agent-directory-paseo'
import { claudeCode } from './agent.ts'
import { type OrganizationAnswer, organizationLine, organizations, organizationSignIn } from './organizations.ts'
import { claudeFiles } from './settings-files.ts'
import { byCommand, type Launched } from './suppliers.ts'

/** Cordis plugin name. */
export const name = 'oaAgentReclaude'
/** The adapter that runs agents in the private daemon, and the store of secret variables. */
export const inject = ['oaPaseoAgents', 'credentials']

/** The command, and the daemon's name for the provider. */
const reclaude = 'reclaude'

/** One organization. */
export interface OrganizationConfig extends ConnectionConfig {
  /** Its code, which the command is started with. */
  organization: string
  /**
   * The directory its sign-in, settings and conversations are in, absolute or from `~/`. Used until the command has said which
   * one it is, as it goes by its own.
   */
  directory: string
  /** Tools Claude Code may not use for it. */
  disallowedTools?: string[]
}

const Organization: z<OrganizationConfig> = z.object({
  ...connectionFields, organization: z.string().required(), directory: z.string().required(), disallowedTools: z.array(z.string()),
})

/** The organizations. A change of them, or of where the command is, applies at once. */
export type Config = ConnectionsConfig<OrganizationConfig>

/** The organizations, and where the command is. */
export const Config = z.object({ ...connectionsFields })

/** What keeps an organization from being used at all. */
const obstacles: Readonly<Partial<Record<OrganizationAnswer['kind'], Exclude<ConnectionObstacle, 'organization-moved'>>>> = {
  unknown: 'organization-unknown', revoked: 'organization-revoked', outdated: 'command-outdated',
}

/** An organization together with how it is started. */
interface Started {
  readonly written: unknown
  readonly command: string
  /** Where the command has it, once that is known. */
  readonly directory: string | undefined
  /** With another answer it is another connection, which is asked anew. */
  readonly kind: OrganizationAnswer['kind'] | undefined
}

/** @param config The place of the command.
 * @returns The command, a path or its name.
 */
function commandOf({ place }: Pick<Config, 'place'>): string {
  const { command } = place.get() as PlaceConfig
  return command === undefined ? reclaude : expandedPath(command)
}

/** @param written An organization as it is written, right or not.
 * @returns Its code, when it has one.
 */
function codeOf(written: unknown): string | undefined {
  const { organization } = (written ?? {}) as { readonly organization?: unknown }
  return typeof organization === 'string' ? organization : undefined
}

/**
 * Take the organizations as connections of Claude Code that are started by the command.
 * @param config - the organizations and the place of the command.
 * @param keys - where secret variables are stored.
 * @returns the connections; each is made anew when the command is somewhere else, or keeps the organization elsewhere.
 */
export function organizationsOf(
  config: Pick<Config, 'suppliers' | 'place'>, keys: KeyStore,
): Connections<Launched & Pick<OrganizationConfig, 'organization'>> {
  let last: { readonly from: unknown; readonly told: string; readonly all: readonly unknown[] } | undefined
  const source = (): readonly unknown[] => {
    const from = config.suppliers.get()
    const command = commandOf(config)
    const known = from.map((written) => {
      const code = codeOf(written) ?? ''
      return { directory: organizations.directoryOf(command, code), kind: organizations.known(command, code)?.kind }
    })
    const told = JSON.stringify([command, known])
    if (last?.from !== from || last.told !== told) {
      last = { from, told, all: from.map((written, index) => (
        { ...written, started: { written, command, directory: undefined, kind: undefined, ...known[index] } satisfies Started }
      )) }
    }
    return last.all
  }
  return new Connections(source, (entry) => {
    const { started: { written, command, directory: actual } } = entry as { readonly started: Started }
    const { organization, directory, ...rest } = Organization(written as OrganizationConfig)
    const [first, ...more] = organizationLine(command, organization)
    return { ...rest, organization, launch: { command: first, arguments: more, configDirectory: actual ?? directory } }
  }, (launched) => {
    const way = byCommand(launched, keys, reclaude)
    const { launch: { command, configDirectory }, organization: code } = launched
    const placeNow = async (): Promise<OrganizationAnswer> => {
      const before = organizations.known(command, code)
      // What spoke against it may have been put right since; one that says nothing is not asked with every message.
      return before?.kind === 'found' || before?.kind === 'unsure' ? before : organizations.look(command, code)
    }
    const signIn = organizationSignIn(command, code)
    return {
      ...way, signIn,
      refusalIn: async (directory) => {
        const answer = await placeNow()
        const obstacle = obstacles[answer.kind]
        if (obstacle === 'command-outdated') return { obstacle }
        if (obstacle !== undefined) return { obstacle, signIn: commandLine(signIn) }
        const isElsewhere = answer.kind === 'found' && expandedPath(answer.directory) !== expandedPath(configDirectory)
        // Only until the connection is made anew: this one would have the conversation looked for in the wrong place.
        return isElsewhere ? { obstacle: 'organization-moved' } : way.refusalIn?.(directory)
      },
    }
  }, changed => organizations.follow(changed))
}

/** @param ctx Host plugin context.
 * @param config The organizations.
 */
export function apply(ctx: Context & { oaPaseoAgents: PaseoAgents }, config: Config): void {
  const connections = organizationsOf(config, ctx.credentials)
  const agent = claudeCode(claudeFiles(undefined), configured(ctx, config, connections, ctx.credentials), undefined, {
    id: brandString<AgentId>(reclaude), provider: reclaude, label: reclaude, command: reclaude, hasOwnAccount: false,
    isInstalled: () => findCommand(commandOf(config)) !== undefined,
  })
  ctx.effect(() => ctx.oaPaseoAgents.register(agent))
}
