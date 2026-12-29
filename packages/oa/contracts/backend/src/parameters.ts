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
