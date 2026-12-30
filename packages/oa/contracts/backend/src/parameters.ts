import type { DirectCapability } from './capabilities/index.ts'
import { BackendError } from './errors.ts'

/** JSON would silently turn an omitted positional argument into an explicit null. */
export function wireArguments(input: unknown = []): unknown[] {
  if (!Array.isArray(input)) throw new BackendError('oa:error.invalid', '直通参数必须是数组')
  let end = input.length
  while (end && input[end - 1] === undefined) end--
  for (let index = 0; index < end; index++) {
    if (input[index] === undefined) throw new BackendError('oa:error.invalid', `参数 ${index} 不能是 undefined`)
  }
  return input.slice(0, end)
}

export function directArguments(row: DirectCapability, input: unknown) {
  const args = wireArguments(input)
  if (args.length > row.max) throw new BackendError('oa:error.invalid', `${row.id} 最多接受 ${row.max} 个参数`)
  if (row.only) {
    const [names] = args
    const isAllowed = Array.isArray(names) && names.length > 0 && names.every(name => row.only!.includes(name))
    if (!isAllowed) throw new BackendError('oa:error.invalid', `${row.id} 只能订 ${row.only.join('、')}`)
  }
  const options = row.options === undefined ? undefined : args[row.options]
  if (options === null || typeof options !== 'object') return args
  for (const key of ['requestId', 'subscribe', 'signal', 'onEvent']) {
    if (Object.hasOwn(options, key)) throw new BackendError('oa:error.invalid', `选项不能包含 ${key}`)
  }
  return args
}
