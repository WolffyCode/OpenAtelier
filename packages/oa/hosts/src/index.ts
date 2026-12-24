/** Local Host identity shared by all windows of one application data root. */
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { Service, type Context } from '@deepseek-ai/cordis'
import { withFileLock, writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { HostId } from '@openatelier/agent-contracts/public'
import type {} from '@openatelier/agent-directory'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { computerName, LocalHostComputer } from './computer.ts'
import { OA_HOST_ROOT_INVALID } from './error-codes.ts'

export { LocalHostComputer } from './computer.ts'
export type { HostComputer } from './types.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    localHostIdentity: LocalHostIdentity
  }
}

const uuid = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/iu
const privateDirectory = 0o700
const privateFile = 0o600

/** The id a stored file holds; undefined for a file that is damaged. */
function parseId(text: string): string | undefined {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch (error) {
    if (error instanceof SyntaxError) return undefined
    throw error
  }
  if (!value || typeof value !== 'object' || !('id' in value)) return undefined
  const { id } = value
  return typeof id === 'string' && uuid.test(id) ? id : undefined
}

async function readOrCreateId(path: string): Promise<string> {
  let text: string | undefined
  try {
    text = await readFile(path, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
  if (text !== undefined) {
    const stored = parseId(text)
    if (stored !== undefined) return stored
    await rename(path, `${path}.bak-${Date.now()}`)
  }
  const id = randomUUID()
  await writeFileAtomic(path, JSON.stringify({ id }) + '\n', { mode: privateFile })
  return id
}

/** Publish the local identity only after the file has been read or durably created. */
export default class LocalHostIdentity extends TypertRemoteService {
  private readonly identity: Promise<{ id: string; name: string }>

  /** @param ctx - Host plugin context. */
  constructor(ctx: Context) {
    const root = process.env.OA_DATA_ROOT
    if (!root || !isAbsolute(root)) {
      throw new HarnessError('OA_DATA_ROOT must be an absolute application data directory', OA_HOST_ROOT_INVALID)
    }
    super(ctx, 'localHostIdentity')
    const folder = join(root, 'oa')
    const file = join(folder, 'host.json')
    const id = mkdir(folder, { recursive: true, mode: privateDirectory }).then(() => withFileLock(file, () => readOrCreateId(file)))
    this.identity = Promise.all([id, computerName()]).then(([stored, name]) => ({ id: stored, name }))
    new LocalHostComputer(ctx, root)
  }

  protected async [Service.init](): Promise<void> {
    const { id, name } = await this.identity
    const entry = { id: brandString<HostId>(id), name, isLocal: true, online: true }
    this.ctx.provide('oaHostSource', { local: () => entry })
  }

  /**
   * Read the identity shared by windows using this application data directory.
   * @returns The persisted UUID and the computer's name as it is now.
   */
  @Remote
  async describe(): Promise<{ id: string; name: string }> {
    return { ...await this.identity }
  }
}
