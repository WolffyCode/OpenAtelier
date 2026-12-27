/** What an open conversation does and shows. */
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { CommandAction, SessionState } from '@openatelier/agent-contracts/public'
import type { WindowParts } from '../window-parts.ts'

/** Carries out an action of the interface for a conversation; `input` is what followed the command. */
export type RunAction = (session: SessionId, input: string) => Promise<void> | void

/** This part of `ctx.agentSessions`. */
export interface ActivityService {
  /** What holds now for those of {@link sessions} that are open. */
  readonly states: HostObservable<ReadonlyMap<SessionId, SessionState>>
  /**
   * Stop only a command the provider still reports as running and individually stoppable.
   * @param session - one of {@link sessions}.
   * @param taskId - the command's task.
   * @returns whether it was asked to stop; false when it no longer can be.
   */
  stopCommand(session: SessionId, taskId: string): Promise<boolean>
  /**
   * Check or repeat one recorded test command.
   * @param session - one of {@link sessions}.
   * @param callId - the call that ran the tests.
   * @param execute - whether to run it again; otherwise it is only checked whether it can be.
   * @param signal - the caller's lifetime.
   * @returns the output of a run, or empty text for a check that passed; null when it cannot be repeated.
   */
  replayTests(session: SessionId, callId: string, execute: boolean, signal: AbortSignal): Promise<string | null>
  /**
   * Read a picture, a test report or one line of a file of a Session's project.
   * @param session - one of {@link sessions}.
   * @param path - the file, absolute or within the project.
   * @param part - `image`, `report`, or the number of the line, from 1.
   * @param signal - the caller's lifetime.
   * @returns a data URL for a picture, or else text; undefined when it cannot be read.
   */
  projectContent(session: SessionId, path: string, part: 'image' | 'report' | number, signal: AbortSignal): Promise<string | undefined>
  /**
   * Carry out what a command after `/` stands for. A command whose action nobody carries out is not offered.
   * @param action - the action.
   * @param run - does it; a rejection is shown to the user as it is worded.
   * @returns the disposer.
   */
  onCommand(action: CommandAction, run: RunAction): () => void
}

/**
 * Make this part of the service.
 * @param parts - what it is made from.
 * @returns the part.
 */
export function activityService(parts: WindowParts): ActivityService {
  const { scope, sessions } = parts
  return {
    states: sessions.states.current,
    onCommand: (action, run) => sessions.commands.register(action, run),
    async stopCommand(session, taskId) {
      const task = sessions.states.current.getSnapshot().get(session)?.tasks?.find(item => item.id === taskId)
      if (task?.kind !== 'command' || task.status !== 'running' || !task.actions.includes('stop-task')) return false
      await sessions.tasks.stop(session,task.id)
      return true
    },
    async replayTests(session, callId, execute, signal) {
      const result = await scope.remote.oaConversation.replayTests(sessions.refOf(session),callId,execute,signal)
      return result.ok ? result.value : null
    },
    async projectContent(session, path, part, signal) {
      const result = await scope.remote.oaConversation.projectContent(sessions.refOf(session), path, part, signal)
      return result.ok ? result.value : undefined
    },
  }
}
