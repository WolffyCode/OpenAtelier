/** The conversations new Sessions go on from, each in one private file until the first message takes it along. */
import { mkdir, readdir, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { brandString } from '@deepseek-ai/dsh-brand'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import type { EarlierConversations } from '@openatelier/agent-contracts/host'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'

const directoryMode = 0o700
const fileMode = 0o600
const extension = '.txt'

/** The kept conversations, and which of them can go. */
export interface EarlierStore extends EarlierConversations {
  /** @param isWanted Whether a Session may still take its conversation along. Asked once the text is there. */
  clean(isWanted: (id: OaSessionId) => boolean): Promise<void>
}

/** What a write that broke off left behind has the name of its file at the start.
 * @param name Name of a file in the directory.
 * @returns The Session it is for, or undefined when this Host did not name it.
 */
function idIn(name: string): OaSessionId | undefined {
  try {
    return brandString<OaSessionId>(decodeURIComponent(name.split(extension)[0] ?? ''))
  } catch {
    // Not ours to remove, and no reason to keep the others.
    return undefined
  }
}

/** Owns one private directory. The names are ids this Host made itself. */
export class EarlierTexts implements EarlierStore {
  /** @param root The private directory, which need not exist. */
  constructor(private readonly root: string) {}

  async keep(id: OaSessionId, text: string): Promise<void> {
    await mkdir(this.root, { recursive: true, mode: directoryMode })
    await writeFileAtomic(this.fileOf(id), text, { mode: fileMode })
  }

  async read(id: OaSessionId): Promise<string | undefined> {
    try {
      return await readFile(this.fileOf(id), 'utf8')
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return undefined
      throw error
    }
  }

  async drop(id: OaSessionId): Promise<void> {
    await rm(this.fileOf(id), { force: true })
  }

  async clean(isWanted: (id: OaSessionId) => boolean): Promise<void> {
    const names = await readdir(this.root).catch((error: unknown) => {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return []
      throw error
    })
    const isUnwanted = (name: string) => {
      const id = idIn(name)
      return id !== undefined && !isWanted(id)
    }
    await Promise.all(names.filter(isUnwanted).map(name => rm(join(this.root, name), { force: true })))
  }

  private fileOf(id: OaSessionId): string { return join(this.root, encodeURIComponent(id) + extension) }
}
