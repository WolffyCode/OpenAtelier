import {
  BackendError, capabilities, methods, type BackendHandlers, type DirectCapability, type Open, type PluginStream,
  type QueueSnapshot, type Source,
} from '@openatelier/contracts-backend'
import { directArguments, parseArguments, rules } from '@openatelier/contracts-backend/arguments'
import {
  PluginContractError, validateValue, type ApiDeclaration, type DirectApi, type Json, type LocalApi, type Schema,
} from '@openatelier/contracts-plugin'
import { listen, type Subscription } from './streams.ts'

type Duplex = Open<Json, Json, Json>
export type CoreHandlers = Omit<BackendHandlers, typeof methods.grantFile>
type Outlet = Parameters<Duplex>[1] & { signal: AbortSignal }
type Direct<Type extends DirectApi['type']> = Pick<DirectCapability, 'max' | 'options'> & {
  api: DirectApi & { type: Type; method: DirectCapability['method'] }
}
export type Binding =
  | { api: LocalApi & { type: 'call' }; kind: 'own'; handle(input: Json): Promise<Json> | Json }
  | { api: LocalApi & { type: 'subscribe' }; kind: 'feed'; handle(input: Json): Source<Json> }
  | { api: LocalApi & { type: 'duplex' }; kind: 'duplex'; handle: Duplex }
  | (Direct<'call'> & { kind: 'pass'; handle(...args: unknown[]): unknown })
  | (Direct<'subscribe'> & { kind: 'watch'; handle(...args: unknown[]): PluginStream<unknown> })
  | (Direct<'subscribe'> & { kind: 'store'; handle(...args: unknown[]): Source<QueueSnapshot | undefined> })

type Registered = {
  id: string
  kind: Binding['kind']
  api?: ApiDeclaration
  noInput?: boolean
  output?(value: unknown): unknown
  parse(input: unknown): unknown[]
  handler(owner: AbortSignal): (...args: never[]) => unknown
}

export function checked(schema: Schema, value: unknown) {
  try { return validateValue(schema, value) } catch (error) {
    if (error instanceof PluginContractError) throw new BackendError('oa:error.invalid')
    throw error
  }
}

function bind(row: Binding): Registered {
  const { kind, api, handle } = row
  const id = api.id
  if (row.kind === 'pass' || row.kind === 'watch' || row.kind === 'store') {
    const direct = { ...row, id, method: row.api.method }
    return { id, kind, api, handler: () => handle, parse: input => directArguments(direct, input) }
  }
  const schema = row.api.input
  return { id, kind, api, handler: () => handle, parse(args) {
    if (!Array.isArray(args) || args.length > 1) throw new BackendError('oa:error.invalid')
    return [checked(schema, args.length ? args[0] : {})]
  } }
}

function output(schema: Schema, out: Outlet): Parameters<Duplex>[1] {
  return {
    send(value) { if (!out.signal.aborted) out.send(checked(schema, value)) }, end: out.end,
    get buffered() { return out.buffered },
  }
}

/** All entry points resolve the same bound row. Authentication and grants belong to the caller. */
export class Access {
  private readonly table = new Map<string, Registered>()

  /** @param grantFile - Tickets are the gateway's own, not the backend core's. */
  constructor(backend: (owner: AbortSignal) => CoreHandlers, domains: Binding[], grantFile: (owner: AbortSignal) => { ticket: string }) {
    const callers = new WeakMap<AbortSignal, CoreHandlers>()
    function forCaller(owner: AbortSignal) {
      let bound = callers.get(owner)
      if (!bound) {
        bound = backend(owner)
        callers.set(owner, bound)
      }
      return bound
    }
    const core = Object.values(capabilities).map((row): Registered => {
      const id = row.id
      const rule = row.kind === 'own' ? rules[row.id] : undefined
      return {
        id, kind: row.kind, api: 'api' in row ? row.api : undefined,
        noInput: rule?.noInput, output: rule?.output,
        parse: args => parseArguments(id, args),
        handler: owner => id === methods.grantFile ? () => grantFile(owner) : forCaller(owner)[id],
      }
    })
    for (const row of [...core, ...domains.map(bind)]) {
      if (this.table.has(row.id)) throw new BackendError('oa:error.conflict', `能力编号重复：${row.id}`)
      this.table.set(row.id, row)
    }
  }

  declarations() {
    return [...this.table.values()].flatMap(row => row.api ? [row.api] : [])
  }

  pluginArguments(api: ApiDeclaration, input: unknown) {
    if ('method' in api) return input
    const value = input === undefined ? {} : input
    if (!this.table.get(api.id)?.noInput) return [value]
    checked(api.input, value)
    return []
  }

  kind(id: string) { return this.table.get(id)?.kind }

  dispatch(owner: AbortSignal, id: string, type: 'call', input: unknown): Promise<unknown>
  dispatch(owner: AbortSignal, id: string, type: 'subscribe', input: unknown): Subscription
  dispatch(owner: AbortSignal, id: string, type: 'duplex', input: unknown, out: Outlet): ReturnType<Duplex>
  dispatch(owner: AbortSignal, id: string, type: ApiDeclaration['type'], input: unknown, out?: Outlet) {
    const row = this.table.get(id)
    if (!row) throw new BackendError('oa:error.not-found')
    const { kind, api } = row
    const expected = kind === 'own' || kind === 'pass' ? 'call' : kind === 'duplex' ? 'duplex' : 'subscribe'
    if (type !== expected) throw new BackendError('oa:error.unsupported')
    const args = row.parse(input)
    const schema = api && 'output' in api ? api.output : undefined
    if (out) args.push(schema ? output(schema, out) : out)
    const result = Reflect.apply(row.handler(owner), undefined, args)
    switch (kind) {
      case 'pass': return Promise.resolve(result)
      case 'own': return Promise.resolve(result).then((value) => {
        if (row.output) return row.output(value)
        return schema ? checked(schema, value) : value
      })
      case 'duplex': return result as ReturnType<Duplex>
      case 'watch': return result as Subscription
      case 'feed': return listen(result as Source<Json>, value => schema ? checked(schema, value) : value)
      case 'store': return listen(result as Source<QueueSnapshot | undefined>) as unknown as Subscription
    }
  }
}
