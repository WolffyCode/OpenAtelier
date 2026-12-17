import { HarnessError } from '@deepseek-ai/dsh-error'
import { z } from 'zod'
import { brandString } from '@deepseek-ai/dsh-brand'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import type { ConversationTarget, ConversationTargetKind } from '@openatelier/canvas/client/contract'
import type { ChatState, ConversationTargetDefinition } from '../contract.ts'
import { OA_CHAT_ALREADY_EXISTS } from './error-codes.ts'

const id = z.string().min(1).transform(value => brandString<OaSessionId>(value))
const envelope = z.object({ target: z.looseObject({ type: z.string().min(1) }) })

/** The parent is routing information, never part of Session identity. */
export const sessionTarget: ConversationTargetDefinition = {
  type: 'session',
  schema: z.object({ type: z.literal('session'), session: id, parent: id.optional() })
    .transform(({ type, session, parent }) => parent === undefined ? { type, session } : { type, session, parent }),
  identity: target => target.session,
  pluginLabel: () => 'OpenAtelier',
}

/** Track a computed value for as long as the canvas subscribes. */
export function observe<T>(sources: readonly HostObservable<unknown>[], read: () => T): HostObservable<T> {
  let inputs: unknown[] | undefined
  let value: T
  return {
    getSnapshot() {
      const next = sources.map(source => source.getSnapshot())
      if (!inputs || next.some((item, index) => item !== inputs?.[index])) {
        value = read()
        inputs = next
      }
      return value
    },
    subscribe(listener) {
      const stops = sources.map(source => source.subscribe(listener))
      return () => { for (const stop of stops) stop() }
    },
  }
}

/** Validate a known target through its own definition and preserve absent plugins' JSON. */
export class Targets {
  readonly revision = createSnapshotStore(0)
  private readonly types = new Map<string, {
    schema: z.ZodType<ConversationTarget>
    identity: (target: ConversationTarget) => string
  }>()

  readonly state: z.ZodType<ChatState> = envelope.transform(({ target }, ctx) => {
    const definition = this.types.get(target.type)
    if (!definition) return { target: target as ConversationTarget }
    const result = definition.schema.safeParse(target)
    if (result.success) return { target: result.data }
    ctx.addIssue({ code: 'custom', message: 'Invalid conversation target', path: ['target'] })
    return z.NEVER
  })

  register<T extends ConversationTargetKind>(definition: ConversationTargetDefinition<T>): () => void {
    const { type, schema, identity } = definition
    if (this.types.has(type)) throw new HarnessError('Duplicate conversation target: ' + type, OA_CHAT_ALREADY_EXISTS)
    const record = { schema, identity: (target: ConversationTarget) => identity(schema.parse(target)) }
    this.types.set(type, record)
    this.revision.set(this.revision.getSnapshot() + 1)
    return () => {
      if (this.types.get(type) !== record) return
      this.types.delete(type)
      this.revision.set(this.revision.getSnapshot() + 1)
    }
  }

  has(type: string): boolean {
    return this.types.has(type)
  }

  identity({ target }: ChatState): string {
    const definition = this.types.get(target.type)
    const key = definition ? definition.identity(target) : JSON.stringify(target)
    return JSON.stringify([target.type, key])
  }
}
