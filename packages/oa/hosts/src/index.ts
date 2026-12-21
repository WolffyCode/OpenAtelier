/** Local Host identity shared by all windows of one application data root. */
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename } from 'node:fs/promises'
import { hostname } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { Service, type Context } from '@deepseek-ai/cordis'
import { withFileLock, writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { HostId } from '@openatelier/agent-contracts/public'
import type {} from '@openatelier/agent-directory'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { OA_HOST_ROOT_INVALID } from './error-codes.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    localHostIdentity: LocalHostIdentity
  }
}

const uuid = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/iu
const privateDirectory = 0o700
const privateFile = 0o600

interface Identity {
  id: string
  name: string
}

function parseIdentity(text: string): Identity | undefined {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch (error) {
    if (error instanceof SyntaxError) return undefined
    throw error
  }
  if (!value || typeof value !== 'object' || !('id' in value) || !('name' in value)) return undefined
  const { id, name } = value
  if (typeof id !== 'string' || !uuid.test(id) || typeof name !== 'string' || !name.trim()) return undefined
  return { id, name }
}

async function readOrCreate(path: string): Promise<Identity> {
  let text: string | undefined
  try {
    text = await readFile(path, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
  if (text !== undefined) {
    const stored = parseIdentity(text)
    if (stored) return stored
    await rename(path, `${path}.bak-${Date.now()}`)
  }
  const identity = { id: randomUUID(), name: hostname() }
  await writeFileAtomic(path, JSON.stringify(identity) + '\n', { mode: privateFile })
  return identity
}

/** Publish the local identity only after the file has been read or durably created. */
export default class LocalHostIdentity extends TypertRemoteService {
  private readonly identity: Promise<Identity>

  /** @param ctx - Host plugin context. */
  constructor(ctx: Context) {
    const root = process.env.OA_DATA_ROOT
    if (!root || !isAbsolute(root)) {
      throw new HarnessError('OA_DATA_ROOT must be an absolute application data directory', OA_HOST_ROOT_INVALID)
    }
    super(ctx, 'localHostIdentity')
    const folder = join(root, 'oa')
    const file = join(folder, 'host.json')
    this.identity = mkdir(folder, { recursive: true, mode: privateDirectory })
      .then(() => withFileLock(file, () => readOrCreate(file)))
  }

  protected async [Service.init](): Promise<void> {
    const { id, name } = await this.identity
    const entry = { id: brandString<HostId>(id), name, isLocal: true, online: true }
    this.ctx.provide('oaHostSource', { local: () => entry })
  }

  /**
   * Read the identity shared by windows using this application data directory.
   * @returns The persisted UUID and host name.
   */
  @Remote
  async describe(): Promise<{ id: string; name: string }> {
    return { ...await this.identity }
  }
}
