/** Looking at an endpoint before it is saved: whether its address answers, and which models it lists. */
import { isSafeAddress } from '../rules.ts'
import type { AddressCheck, CliKind, ModelListing, Protocol } from '../types.ts'

const PATIENCE_MS = 8000
/** The most a list of models may take, far above what any endpoint sends. */
const LISTING_LIMIT = 4 * 1024 * 1024
const ANTHROPIC_VERSION = '2023-06-01'
const NO_SUCH_HOST: ReadonlySet<unknown> = new Set(['ENOTFOUND', 'EAI_AGAIN'])

/** What asks the network, as the Host's own `fetch` does. */
export type Fetch = (address: string, init: RequestInit) => Promise<Response>

/** An endpoint to be asked for its models. */
export interface Endpoint {
  readonly kind: CliKind
  readonly address: string
  /** Only for DeepSeek's agent; the other CLIs speak one protocol each. */
  readonly protocol?: Protocol | undefined
  readonly key: string | undefined
}

function failureOf(error: unknown): AddressCheck {
  if (!(error instanceof Error)) return { kind: 'unreachable' }
  if (error.name === 'TimeoutError') return { kind: 'timed-out' }
  const { cause } = error
  const code = cause instanceof Error && 'code' in cause ? cause.code : undefined
  return { kind: NO_SUCH_HOST.has(code) ? 'no-such-host' : 'unreachable' }
}

/**
 * Ask an address for anything. Whatever it answers, it is there; neither the key nor a model is tried.
 * @param address - the address as the user typed it.
 * @param ask - asks the network.
 * @returns how long the answer took, or why there was none.
 */
export async function checkAddress(address: string, ask: Fetch): Promise<AddressCheck> {
  if (!isSafeAddress(address.trim())) return { kind: 'malformed' }
  const started = performance.now()
  try {
    const answer = await ask(address.trim(), { redirect: 'manual', signal: AbortSignal.timeout(PATIENCE_MS) })
    const milliseconds = Math.max(1, Math.round(performance.now() - started))
    await answer.body?.cancel()
    return { kind: 'reached', milliseconds }
  } catch (error) {
    return failureOf(error)
  }
}

function protocolOf({ kind, protocol }: Endpoint): Protocol {
  if (kind === 'claude') return 'anthropic-messages'
  return kind === 'codex' ? 'openai-responses' : protocol ?? 'openai-completions'
}

/** The addresses a list may be at: some endpoints are given with their version, others without. */
function listingsOf(address: string, protocol: Protocol): string[] {
  const base = address.trim().replace(/\/+$/, '')
  const versions = protocol === 'google-generative-ai' ? ['v1beta'] : ['v1']
  const isVersioned = /\/v\d+(?:beta)?$/.test(base)
  return isVersioned ? [`${base}/models`] : [...versions.map(version => `${base}/${version}/models`), `${base}/models`]
}

function headersOf(protocol: Protocol, key: string | undefined): Record<string, string> {
  if (key === undefined) return {}
  if (protocol === 'google-generative-ai') return { 'x-goog-api-key': key }
  const bearer = { authorization: `Bearer ${key}` }
  return protocol === 'anthropic-messages' ? { ...bearer, 'x-api-key': key, 'anthropic-version': ANTHROPIC_VERSION } : bearer
}

/** The ids in an answer: `data[].id` as OpenAI and Anthropic write it, `models[].name` as Google does. */
function idsIn(answer: unknown): string[] {
  if (typeof answer !== 'object' || answer === null) return []
  const { data, models } = answer as { readonly data?: unknown; readonly models?: unknown }
  const listed: unknown[] = [data, models].find(Array.isArray) ?? []
  const ids = listed.flatMap((entry) => {
    if (typeof entry !== 'object' || entry === null) return []
    const { id, name } = entry as { readonly id?: unknown; readonly name?: unknown }
    const told = id ?? name
    return typeof told === 'string' && told !== '' ? [told.replace(/^models\//, '')] : []
  })
  return [...new Set(ids)]
}

/** Read an answer as far as the limit goes; one that is longer is no list of models. */
async function textOf({ body }: Response): Promise<string | undefined> {
  if (body === null) return undefined
  const decoder = new TextDecoder()
  let text = ''
  for await (const chunk of body) {
    text += decoder.decode(chunk, { stream: true })
    if (text.length > LISTING_LIMIT) return undefined
  }
  return text
}

/**
 * Ask an endpoint which models it has. The key goes nowhere but to that address: a redirect is not followed.
 * @param endpoint - the endpoint, with the key it takes.
 * @param ask - asks the network.
 * @returns the ids it lists; none when it does not say.
 */
export async function listModels(endpoint: Endpoint, ask: Fetch): Promise<ModelListing> {
  const { address, key } = endpoint
  if (!isSafeAddress(address.trim())) return { ids: [] }
  const protocol = protocolOf(endpoint)
  const signal = AbortSignal.timeout(PATIENCE_MS)
  for (const listing of listingsOf(address, protocol)) {
    try {
      const answer = await ask(listing, { redirect: 'manual', headers: headersOf(protocol, key), signal })
      const text = answer.ok ? await textOf(answer) : undefined
      if (!answer.ok) await answer.body?.cancel()
      const ids = text === undefined ? [] : idsIn(JSON.parse(text))
      if (ids.length > 0) return { ids }
    } catch (_error) {
      // No answer, or one that is no JSON: the next address may have the list, and the page says so when none has.
      if (signal.aborted) return { ids: [] }
    }
  }
  return { ids: [] }
}
