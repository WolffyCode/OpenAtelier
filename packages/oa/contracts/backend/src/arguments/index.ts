import { BackendError } from '../errors.ts'
import type { Args } from '../types.ts'
import { chat } from './chat.ts'
import { layout } from './layout.ts'

const rules = { ...chat, ...layout }

export function parseArguments<M extends keyof typeof rules>(method: M, args: unknown): Args<M> {
  const result = rules[method].safeParse(args)
  if (!result.success) throw new BackendError('oa:error.invalid')
  return result.data as Args<M>
}
