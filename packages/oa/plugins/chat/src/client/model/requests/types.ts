import type {
  AgentPermissionRequest, AgentPermissionResponse, methods, RemoteError, Result,
} from '@openatelier/contracts-backend'
import type { QuestionAction, QuestionForm } from './question.ts'

export type PermissionResult = Result<typeof methods.respond>

export interface RequestsState {
  /** Answers, including secrets, stay in the model and never enter a tab draft. */
  forms: ReadonlyMap<string, QuestionForm>
  resultKind?: AgentPermissionRequest['kind']
  /** The question ended without an answer, whoever ended it. */
  dismissed?: boolean
  pending: readonly AgentPermissionRequest[]
  submitting: Readonly<Record<string, true>>
  failures: Readonly<Record<string, RemoteError>>
  result: PermissionResult | null
}

export interface RequestsCommands {
  respond(requestId: string, response: AgentPermissionResponse): Promise<void>
  editQuestion(requestId: string, action: QuestionAction): void
  answerQuestion(requestId: string, dismiss?: boolean): Promise<void>
}
