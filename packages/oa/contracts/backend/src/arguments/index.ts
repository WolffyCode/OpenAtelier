import { BackendError } from '../errors.ts'
import { capabilities } from '../methods.ts'
import type { DirectCapability } from '../capabilities/index.ts'
import { directArguments } from '../parameters.ts'
import type { Args, Method } from '../types.ts'
import { chat } from './chat.ts'
import { files } from './files.ts'
import { layout } from './layout.ts'
import { preferences } from './preferences.ts'

export const rules = { ...chat, ...layout, ...preferences, ...files }

export { directArguments }

export function parseArguments<M extends Method>(method: M, args: unknown): Args<M> {
  const row = capabilities[method]
  if ('method' in row) return directArguments(row satisfies DirectCapability, args) as Args<M>
  const rule = rules[row.id]
  const result = rule.input.safeParse(args)
  if (!result.success) throw new BackendError('oa:error.invalid')
  const [input] = result.data
  if ('fits' in rule && input && !rule.fits(input)) throw new BackendError('oa:error.overflow')
  return result.data as Args<M>
}
