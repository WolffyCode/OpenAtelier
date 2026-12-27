/** What conversations run with. */
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {
  AgentEntry, AgentId, ConfigChange, ConfigOption, LaunchProfile, ProfileBook, ProfileFields, ProfileRequest, SupplierId,
} from '@openatelier/agent-contracts/public'
import { SETTINGS_PAGES } from '@openatelier/settings/client/contract'
import type { AgentChoice } from '../directory/drafts-service.ts'
import { explained } from '../errors.ts'
import { modeWords, type ModeWords } from '../modes/words.ts'
import { profilePanel } from '../profiles.ts'
import { switchWords, type SwitchWords } from '../switches/words.ts'
import type { WindowParts } from '../window-parts.ts'

/** Settings opened from a model picker. */
export type ProfileEditor = ({ kind: 'edit'; id: string } | { kind: 'create'; fields: ProfileFields }) & { cwd?: string }

/** Discovery status, shared by the picker and both settings views. */
export type ProfileIssue = { kind: 'missing' | 'invalid' } | { kind: 'loading' | 'failed'; reason: string }

/** A profile with display labels and a checked selection. */
export interface ProfileRow {
  readonly profile: LaunchProfile
  readonly issue?: ProfileIssue
  readonly choice: AgentChoice | undefined
  readonly description: string
  readonly unattended: boolean
}

/** Access to the local Host's profile library. */
export interface ProfilePanel {
  readonly agents: HostObservable<readonly AgentEntry[]>
  controls(agentId: AgentId, supplierId: SupplierId, modelId: string, cwd?: string): Promise<readonly ConfigOption[]>
  switchWords(option: ConfigOption): SwitchWords | undefined
  access(request: ProfileRequest, cwd?: string): Promise<ProfileBook>
  providerName(agent: AgentEntry, supplier: AgentEntry['suppliers'][number]): string
  issue(book: ProfileBook, provider: string, agents: readonly AgentEntry[]): ProfileIssue | undefined
  rows(book: ProfileBook, agents: readonly AgentEntry[]): readonly ProfileRow[]
  open(editor?: ProfileEditor): void
  take(): ProfileEditor | undefined
  modeWords(mode: AgentEntry['modes'][number]): ModeWords
}

/** This part of `ctx.agentSessions`. */
export interface SettingsService {
  readonly profiles: ProfilePanel
  /**
   * Say what a mode of an agent is called and what the agent does in it, the same for every agent of one level.
   * @param mode - one of the agent's modes.
   * @returns the words, in the interface's language.
   */
  modeWords(mode: AgentEntry['modes'][number]): ModeWords
  /**
   * Say what one of an agent's own switches is called and what it does, the same for every agent that has it.
   * @param option - the switch as the agent describes it.
   * @returns the words, in the interface's language; undefined for one nothing is known of, which keeps the agent's own.
   */
  switchWords(option: Pick<ConfigOption, 'id' | 'category'>): SwitchWords | undefined
  /**
   * Have an open conversation go on with another model, strength or mode of its agent.
   * @param session - one of {@link states}.
   * @param choice - what it is to run with.
   * @returns once the agent took it; rejects with the reason in the user's words.
   */
  configure(session: SessionId, choice: AgentChoice): Promise<void>
  /**
   * Give one setting of an open conversation another value.
   * @param session - one of {@link states}.
   * @param change - the setting and a value of its type.
   * @returns once the agent took it; rejects with the reason in the user's words.
   */
  change(session: SessionId, change: ConfigChange): Promise<void>
  /**
   * Read what a conversation runs with, or what a blank one is to start with, to go on the same way.
   * @param session - one of {@link sessions}, or a blank conversation an agent was chosen for.
   * @returns its agent and settings, undefined for any other conversation.
   */
  settingsOf(session: SessionId): AgentChoice | undefined
  /**
   * Read what a new conversation with the agent of another one starts with.
   * @param session - what {@link settingsOf} takes.
   * @returns the settings of that one, but on the agent's own choice of connection and its defaults where the Host sets
   * one, and without a connection while that is not known; undefined for any other conversation.
   */
  startingSettingsOf(session: SessionId): AgentChoice | undefined
}

/**
 * Make this part of the service.
 * @param parts - what it is made from.
 * @returns the part.
 */
export function settingsService(parts: WindowParts): SettingsService {
  const { scope, hostId, sessions, known, translate, translateMode, translateSwitch } = parts
  const { settings, states } = sessions
  return {
    profiles: profilePanel(known, async (request, cwd) => {
      const result = await scope.remote.oaAgentCatalog.profiles({ hostId, ...(cwd && { cwd }) }, request)
      if (!result.ok) throw explained(result.error, request.kind === 'list' ? 'read' : 'configure', translate)
      return result.value
    }, mode => modeWords(mode, translateMode), translate, () => {
      scope.get('settingsPanel')?.open(SETTINGS_PAGES.agentPresets)
    }, async (agentId, supplierId, modelId, cwd) => {
      const result = await scope.remote.oaAgentCatalog.options({ hostId, agentId, supplierId, modelId, cwd: cwd ?? scope.remote.$host.home ?? '/' })
      if (!result.ok) throw explained(result.error, 'read', translate)
      return result.value.filter(option => option.category !== 'planning')
    }, option => switchWords(option, translateSwitch)),
    modeWords: mode => modeWords(mode, translateMode), switchWords: option => switchWords(option, translateSwitch),
    configure: (session, choice) => settings.configure(session, choice),
    change: (session, change) => states.change(session, change),
    settingsOf: session => settings.settingsOf(session),
    startingSettingsOf: session => settings.startingSettingsOf(session),
  }
}
