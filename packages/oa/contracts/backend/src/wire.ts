/** Values of Paseo and of our own services over JSON, without losing what JSON has no notation for. */
import { BackendError, remoteError, restoreError, type RemoteError } from './errors.ts'

const tag = 'oa:type'
type Tagged = { [tag]: string; value?: unknown }

function isRecord(value: object) {
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

/** An absent field and one that is `undefined` read the same, so only `undefined` in a list needs a notation. */
function isJson(value: unknown): boolean {
  if (typeof value === 'number') return Number.isFinite(value)
  if (typeof value !== 'object') return ['undefined', 'string', 'boolean'].includes(typeof value)
  if (value === null) return true
  if (Array.isArray(value)) {
    for (const item of value) if (item === undefined || !isJson(item)) return false
    return true
  }
  return isRecord(value) && !Object.hasOwn(value, tag) && Object.values(value).every(isJson)
}

/**
 * @param value - Records, lists, maps, sets, dates and errors. Anything else throws instead of arriving empty.
 * @returns The value itself if JSON is enough. Otherwise a copy with notations for {@link unpack}.
 */
export function pack(value: unknown): unknown {
  if (isJson(value)) return value
  const seen = new Map<object, number>()
  function note(type: string, value?: unknown): Tagged { return { [tag]: type, value } }
  function visit(value: unknown): unknown {
    if (value === undefined) return note('undefined')
    if (typeof value !== 'object' || value === null) {
      if (isJson(value)) return value
      throw new BackendError('oa:error.unsupported', '这种值传不过去：' + typeof value)
    }
    const known = seen.get(value)
    if (known !== undefined) return note('same', known)
    seen.set(value, seen.size)
    if (Array.isArray(value)) return Array.from(value, visit)
    if (value instanceof Map) return note('map', Array.from(value, ([key, item]) => [visit(key), visit(item)]))
    if (value instanceof Set) return note('set', Array.from(value, visit))
    if (value instanceof Date) return note('date', value.getTime())
    if (value instanceof Error) return note('error', remoteError(value))
    if (!isRecord(value)) throw new BackendError('oa:error.unsupported', '这种值传不过去：' + value.constructor?.name)
    const present = Object.entries(value).filter(([, field]) => field !== undefined)
    const fields = Object.fromEntries(present.map(([name, field]) => [name, visit(field)]))
    return Object.hasOwn(value, tag) ? note('object', fields) : fields
  }
  return visit(value)
}

/**
 * Reverses {@link pack} in place. An object that occurred twice is one object again.
 * The process of a plugin runs the text of this function in the realm of the plugin. It must not refer to this module.
 */
export function unpack(value: unknown, restore: (fields: RemoteError) => Error): unknown {
  // In the order in which `pack` met them.
  const objects: unknown[] = []
  function keep<T>(object: T) {
    objects.push(object)
    return object
  }
  function fill(fields: Record<string, unknown>) {
    keep(fields)
    for (const name of Object.keys(fields)) fields[name] = visit(fields[name])
    return fields
  }
  function visit(value: unknown): unknown {
    if (typeof value !== 'object' || value === null) return value
    if (Array.isArray(value)) {
      keep(value)
      for (let i = 0; i < value.length; i++) value[i] = visit(value[i])
      return value
    }
    if (!Object.hasOwn(value, 'oa:type')) return fill(value as Record<string, unknown>)
    const tagged = value as { 'oa:type': string; value: never }
    switch (tagged['oa:type']) {
      case 'undefined': return undefined
      case 'same': return objects[tagged.value]
      case 'date': return keep(new Date(tagged.value))
      case 'error': return keep(restore(tagged.value))
      case 'object': return fill(tagged.value)
      case 'map': {
        const map = keep(new Map<unknown, unknown>())
        for (const [key, item] of tagged.value as [unknown, unknown][]) map.set(visit(key), visit(item))
        return map
      }
      case 'set': {
        const set = keep(new Set<unknown>())
        for (const item of tagged.value as unknown[]) set.add(visit(item))
        return set
      }
      default: throw new Error('Unknown notation: ' + tagged['oa:type'])
    }
  }
  return visit(value)
}

export function encode(frame: object) {
  return JSON.stringify(pack(frame))
}

export function decode(text: string): unknown {
  const frame: unknown = JSON.parse(text)
  // Nearly every frame is plain JSON. Looking for the notation in the text is much cheaper than walking the values.
  return text.includes(`"${tag}"`) ? unpack(frame, restoreError) : frame
}
