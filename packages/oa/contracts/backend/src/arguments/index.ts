import { BackendError } from '../errors.ts'
import { capabilities } from '../methods.ts'
import { directArguments } from '../parameters.ts'
import type { Args, Method } from '../types.ts'
import { chat } from './chat.ts'
import { layout } from './layout.ts'

export const rules = { ...chat, ...layout }

export { directArguments }

export function parseArguments<M extends Method>(method: M, args: unknown): Args<M> {
  const row = capabilities[method]
  if ('method' in row) return directArguments(row, args) as Args<M>
  const result = rules[row.id].input.safeParse(args)
  if (!result.success) throw new BackendError('oa:error.invalid')
  return result.data as Args<M>
}
