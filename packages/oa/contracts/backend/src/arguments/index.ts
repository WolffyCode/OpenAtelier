import type { DirectCapability } from '../capabilities/index.ts'
import { BackendError } from '../errors.ts'
import { capabilities } from '../methods.ts'
import { wireArguments } from '../parameters.ts'
import type { Args, Method } from '../types.ts'
import { chat } from './chat.ts'
import { layout } from './layout.ts'

export const rules = { ...chat, ...layout }

export function directArguments(row: DirectCapability, input: unknown) {
  const args = wireArguments(input)
  if (args.length > row.max) throw new BackendError('oa:error.invalid', `${row.id} 最多接受 ${row.max} 个参数`)
  const options = row.options === undefined ? undefined : args[row.options]
  if (options === null || typeof options !== 'object') return args
  for (const key of ['requestId', 'subscribe', 'signal', 'onEvent']) {
    if (Object.hasOwn(options, key)) throw new BackendError('oa:error.invalid', `选项不能包含 ${key}`)
  }
  return args
}

export function parseArguments<M extends Method>(method: M, args: unknown): Args<M> {
  const row = capabilities[method]
  if ('method' in row) return directArguments(row, args) as Args<M>
  const result = rules[row.id].input.safeParse(args)
  if (!result.success) throw new BackendError('oa:error.invalid')
  return result.data as Args<M>
}
