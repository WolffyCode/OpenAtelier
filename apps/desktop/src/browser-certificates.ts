/** Certificates the system does not trust and the user accepted all the same, each for one host, for a week. */
import { mkdir, readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import { z } from 'zod'

const DAY_MS = 24 * 60 * 60 * 1000
/** How long an acceptance holds, as in Chrome. */
export const ACCEPTED_FOR_MS = 7 * DAY_MS

/** Schemes whose requests show a certificate. */
const SECURE_SCHEMES: ReadonlySet<string> = new Set(['https:', 'wss:'])

const acceptedSchema = z.strictObject({ fingerprint: z.string(), error: z.string(), until: z.number() })
const documentSchema = z.strictObject({ version: z.literal(2), hosts: z.record(z.string(), z.array(acceptedSchema)) })

/** One certificate accepted for a host: which, in spite of what, and until when in milliseconds since the epoch. */
type Accepted = z.infer<typeof acceptedSchema>

/** What a certificate is accepted for, or asked about. */
export interface CertificateCase {
  /** From {@link certificateHostOf}. */
  readonly host: string
  readonly fingerprint: string
  /** What is wrong with it, in Chromium's words: accepted for one fault, a certificate is asked about again for another. */
  readonly error: string
}

/**
 * The host a certificate is accepted for, without its port, as cookies do not tell ports apart either.
 * @param address - an absolute URL.
 * @returns the host, an IPv6 address in brackets; undefined for an address without a certificate.
 */
export function certificateHostOf(address: string): string | undefined {
  if (!URL.canParse(address)) return undefined
  const { protocol, hostname } = new URL(address)
  return SECURE_SCHEMES.has(protocol) ? hostname : undefined
}

/** What was accepted, kept on this computer. A record that cannot be read accepts nothing. */
export class BrowserCertificates {
  private readonly path: string
  private known: Promise<Map<string, readonly Accepted[]>> | undefined
  private saving: Promise<void> = Promise.resolve()

  /**
   * @param userData - Electron's userData directory.
   * @param now - the clock.
   */
  constructor(userData: string, private readonly now: () => number = Date.now) {
    this.path = join(userData, 'desktop', 'browser-certificates.json')
  }

  /**
   * @param asked - the certificate a host shows now, and its fault.
   * @returns whether the user accepted this very certificate for this host in spite of this very fault, within the week.
   */
  async isAccepted({ host, fingerprint, error }: CertificateCase): Promise<boolean> {
    return (await this.acceptedOf(host)).some(each => each.fingerprint === fingerprint && each.error === error)
  }

  /**
   * @param host - from {@link certificateHostOf}.
   * @returns whether any certificate is accepted for it now.
   */
  async hasAny(host: string): Promise<boolean> {
    return (await this.acceptedOf(host)).length > 0
  }

  /**
   * Accept a certificate for a week from now, besides the others accepted for its host.
   * @param accepted - the certificate, its host and its fault.
   * @returns once it is saved; what could not be saved is not accepted.
   */
  accept({ host, fingerprint, error }: CertificateCase): Promise<void> {
    const until = this.now() + ACCEPTED_FOR_MS
    return this.change((known) => {
      const others = (known.get(host) ?? []).filter(each => each.fingerprint !== fingerprint || each.error !== error)
      known.set(host, [...others, { fingerprint, error, until }])
    })
  }

  /**
   * Take back everything accepted for a host.
   * @param host - from {@link certificateHostOf}.
   * @returns once it is saved.
   */
  async revoke(host: string): Promise<void> {
    // At once, whether or not it can be saved.
    this.known = Promise.resolve(new Map([...await this.read()].filter(([each]) => each !== host)))
    await this.change((known) => { known.delete(host) })
  }

  /**
   * Forget what was accepted longer than a week ago.
   * @returns whether there was any: connections made under it may still be open then.
   */
  async dropExpired(): Promise<boolean> {
    const known = await this.read()
    const isAnyOver = [...known.values()].flat().some(each => !this.isValid(each))
    if (!isAnyOver) return false
    this.known = Promise.resolve(this.valid(known))
    this.change(() => {}).catch((error: unknown) => {
      // They stay in the file, and are left out again when it is read.
      console.error('Desktop browser: the certificates accepted long ago could not be taken out of the record', error)
    })
    return true
  }

  /** A clock set back, or a changed file, must not make an acceptance last longer than it was given for. */
  private isValid({ until }: Accepted): boolean {
    const left = until - this.now()
    return left > 0 && left <= ACCEPTED_FOR_MS
  }

  private valid(known: ReadonlyMap<string, readonly Accepted[]>): Map<string, readonly Accepted[]> {
    const hosts = [...known].map(([host, accepted]) => [host, accepted.filter(each => this.isValid(each))] as const)
    return new Map(hosts.filter(([, accepted]) => accepted.length > 0))
  }

  private async acceptedOf(host: string): Promise<readonly Accepted[]> {
    return ((await this.read()).get(host) ?? []).filter(each => this.isValid(each))
  }

  /**
   * Change the record and save it; the changes come one after the other. What is over stays in it: only
   * {@link dropExpired} takes that out, as it alone has the connections made under it closed.
   */
  private change(edit: (known: Map<string, readonly Accepted[]>) => void): Promise<void> {
    const save = async (): Promise<void> => {
      const next = new Map(await this.read())
      edit(next)
      await mkdir(dirname(this.path), { recursive: true, mode: 0o700 })
      await writeFileAtomic(this.path, `${JSON.stringify({ version: 2, hosts: Object.fromEntries(next) }, null, 2)}\n`, { mode: 0o600 })
      this.known = Promise.resolve(next)
    }
    const saved = this.saving.then(save)
    // The next one is saved whatever became of this one, which its caller hears of.
    this.saving = saved.catch(() => {})
    return saved
  }

  private read(): Promise<Map<string, readonly Accepted[]>> {
    this.known ??= this.load()
    return this.known
  }

  private async load(): Promise<Map<string, readonly Accepted[]>> {
    try {
      const { hosts } = documentSchema.parse(JSON.parse(await readFile(this.path, 'utf8')))
      return new Map(Object.entries(hosts))
    } catch (error) {
      const isFirstUse = (error as NodeJS.ErrnoException).code === 'ENOENT'
      if (!isFirstUse) console.error('Desktop browser: the accepted certificates could not be read; none is accepted', error)
      return new Map()
    }
  }
}
