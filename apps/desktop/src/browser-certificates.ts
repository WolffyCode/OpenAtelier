/** Certificates the system does not trust and the user accepted all the same, each for one site alone. */
import { mkdir, readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import { z } from 'zod'

const SECURE_PORTS: Readonly<Record<string, string>> = { 'https:': '443', 'wss:': '443' }

/** Fingerprints by site. */
const documentSchema = z.strictObject({ version: z.literal(1), sites: z.record(z.string(), z.string()) })

/**
 * The site a certificate is accepted for: a host name with its port.
 * @param address - an absolute URL.
 * @returns `host:port`; undefined for an address without a certificate.
 */
export function certificateSiteOf(address: string): string | undefined {
  if (!URL.canParse(address)) return undefined
  const { protocol, hostname, port } = new URL(address)
  const usualPort = SECURE_PORTS[protocol]
  if (usualPort === undefined) return undefined
  return `${hostname}:${port === '' ? usualPort : port}`
}

/** What was accepted, kept on this computer. A record that cannot be read accepts nothing. */
export class BrowserCertificates {
  private readonly path: string
  private known: Promise<Map<string, string>> | undefined
  private saving: Promise<void> = Promise.resolve()

  /** @param userData - Electron's userData directory. */
  constructor(userData: string) { this.path = join(userData, 'desktop', 'browser-certificates.json') }

  /**
   * @param site - from {@link certificateSiteOf}.
   * @param fingerprint - of the certificate the site shows now.
   * @returns whether the user accepted this very certificate for this very site.
   */
  async isAccepted(site: string, fingerprint: string): Promise<boolean> {
    return (await this.read()).get(site) === fingerprint
  }

  /**
   * Accept a certificate for a site, in place of the one accepted before.
   * @param site - from {@link certificateSiteOf}.
   * @param fingerprint - of the certificate.
   * @returns once it is saved; what could not be saved is not accepted.
   */
  accept(site: string, fingerprint: string): Promise<void> {
    const save = async (): Promise<void> => {
      const known = await this.read()
      const sites = Object.fromEntries([...known, [site, fingerprint]])
      await mkdir(dirname(this.path), { recursive: true, mode: 0o700 })
      await writeFileAtomic(this.path, `${JSON.stringify({ version: 1, sites }, null, 2)}\n`, { mode: 0o600 })
      known.set(site, fingerprint)
    }
    const saved = this.saving.then(save)
    // The next one is saved whatever became of this one, which its caller hears of.
    this.saving = saved.catch(() => {})
    return saved
  }

  private read(): Promise<Map<string, string>> {
    this.known ??= this.load()
    return this.known
  }

  private async load(): Promise<Map<string, string>> {
    try {
      const { sites } = documentSchema.parse(JSON.parse(await readFile(this.path, 'utf8')))
      return new Map(Object.entries(sites))
    } catch (error) {
      const isFirstUse = (error as NodeJS.ErrnoException).code === 'ENOENT'
      if (!isFirstUse) console.error('Desktop browser: the accepted certificates could not be read; none is accepted', error)
      return new Map()
    }
  }
}
