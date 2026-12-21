/** The conversations new Sessions go on from, each in one private file until the first message takes it along. */
import { mkdir, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import type { EarlierConversations } from '@openatelier/agent-contracts/host'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'

const directoryMode = 0o700
const fileMode = 0o600

/** Owns one private directory. The names are ids this Host made itself. */
export class EarlierTexts implements EarlierConversations {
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

  private fileOf(id: OaSessionId): string { return join(this.root, `${encodeURIComponent(id)}.txt`) }
}
