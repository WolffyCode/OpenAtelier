/** What is typed to reach another computer, and whether it can be meant. Nothing here is kept or sent. */
import type { HostRoute } from '@openatelier/hosts/client/contract'
import type { HostLocaleKey } from './locales.ts'

/** The three ways to reach another computer. */
export type RouteKind = HostRoute['kind']

/** Everything typed, of all three ways, so that turning between them loses nothing. */
export interface HostForm {
  readonly host: string
  readonly port: string
  readonly password: string
  readonly isSecure: boolean
  readonly target: string
  /** The password of the host at the other end of the SSH connection. */
  readonly hostPassword: string
  readonly link: string
}

/** Nothing typed yet. */
export const EMPTY_FORM: HostForm = { host: '', port: '', password: '', isSecure: false, target: '', hostPassword: '', link: '' }

/** The fields that hold text. */
export type HostTextField = Exclude<keyof HostForm, 'isSecure'>

/** Why what is typed cannot be meant, and in which field. */
export interface FormProblem {
  readonly field: HostTextField
  readonly words: HostLocaleKey
}

const MAX_PORT = 65_535
/** An address as it is passed on: scheme, host (an IPv6 one in brackets), port and a query. */
const ADDRESS = /^(?:(?<scheme>tcp|https?|wss?):\/\/)?(?<host>\[[^\]]+\]|[^:/?#\s]+)(?::(?<port>\d+))?\/?(?:\?(?<query>.*))?$/u
const SECURE_SCHEMES: readonly string[] = ['https', 'wss']
/** What `ssh` would take for an option, or for more than one word. */
const NO_TARGET = /^-|\s/u
const PAIRING_OFFER = /#offer=\S/u

function isPort(text: string): boolean {
  const port = Number(text)
  return /^\d+$/u.test(text) && port >= 1 && port <= MAX_PORT
}

/**
 * Find what is wrong with the fields of one way.
 * @param kind - the way.
 * @param form - what is typed.
 * @returns the first problem; undefined when there is none.
 */
export function findProblem(kind: RouteKind, form: HostForm): FormProblem | undefined {
  switch (kind) {
    case 'direct':
      if (form.host.trim() === '') return { field: 'host', words: 'problem.host' }
      return isPort(form.port.trim()) ? undefined : { field: 'port', words: 'problem.port' }
    case 'ssh': {
      const target = form.target.trim()
      if (target === '') return { field: 'target', words: 'problem.target' }
      return NO_TARGET.test(target) ? { field: 'target', words: 'problem.target.form' } : undefined
    }
    case 'relay':
      if (form.link.trim() === '') return { field: 'link', words: 'problem.link' }
      return PAIRING_OFFER.test(form.link) ? undefined : { field: 'link', words: 'problem.link.form' }
  }
}

/**
 * Take a whole address apart that was pasted into the field of the host.
 * @param text - what was pasted.
 * @returns the fields it fills; undefined for a host alone.
 */
export function splitAddress(text: string): Partial<HostForm> | undefined {
  const { scheme, host, port, query = '' } = ADDRESS.exec(text.trim())?.groups ?? {}
  if (host === undefined || (scheme === undefined && port === undefined)) return undefined
  const asked = new URLSearchParams(query)
  const password = asked.get('password')
  const isSecure = (scheme !== undefined && SECURE_SCHEMES.includes(scheme)) || asked.get('ssl') === 'true'
  return { host, isSecure, ...port === undefined ? {} : { port }, ...password === null ? {} : { password } }
}
