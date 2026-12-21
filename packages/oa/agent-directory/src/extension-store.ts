/** Agent plugins, MCP servers and instructions as the user set them, in one private file. Secrets are in the credential store. */
import { mkdir, readFile } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { McpServerId, PluginId } from '@openatelier/agent-contracts/extensions'
import { z } from 'zod'
import { failure } from './failures.ts'

const directoryMode = 0o700
const fileMode = 0o600
const formatVersion = 1
const variables = z.array(z.discriminatedUnion('secret', [
  z.strictObject({ name: z.string().min(1), secret: z.literal(false), value: z.string() }),
  z.strictObject({ name: z.string().min(1), secret: z.literal(true) }),
]))
const content = z.strictObject({
  formatVersion: z.literal(formatVersion),
  plugins: z.array(z.strictObject({
    id: z.string().min(1).transform(value => brandString<PluginId>(value)),
    name: z.string().min(1), path: z.string().refine(isAbsolute), enabled: z.boolean(),
    /** The content the user agreed to, of which there is a copy. */
    fingerprint: z.string(),
  })),
  mcpServers: z.array(z.strictObject({
    id: z.string().min(1).transform(value => brandString<McpServerId>(value)), name: z.string().min(1), enabled: z.boolean(),
    transport: z.discriminatedUnion('type', [
      z.strictObject({ type: z.literal('stdio'), command: z.string().min(1), args: z.array(z.string()), variables }),
      z.strictObject({ type: z.enum(['http', 'sse']), url: z.string(), variables }),
    ]),
  })),
  instructions: z.string(),
})

/** Everything stored. */
export type StoredExtensions = z.output<typeof content>

/** The file has one writer: the Host that holds the lock of the Session index beside it. */
export class ExtensionStore {
  private tail = Promise.resolve()

  private constructor(private readonly path: string, private committed: StoredExtensions) {}

  /**
   * @param root Private desktop root.
   * @returns The stored extensions, empty at first.
   * @throws When the file is damaged. It is never overwritten then.
   */
  static async open(root: string): Promise<ExtensionStore> {
    const directory = join(root, 'oa', 'contract')
    await mkdir(directory, { recursive: true, mode: directoryMode })
    const path = join(directory, 'extensions.json')
    let text: string
    try {
      text = await readFile(path, 'utf8')
    } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw failure('storage', error)
      return new ExtensionStore(path, { formatVersion, plugins: [], mcpServers: [], instructions: '' })
    }
    try {
      return new ExtensionStore(path, content.parse(JSON.parse(text)))
    } catch (error) {
      throw failure('storage', error)
    }
  }

  get state(): StoredExtensions { return this.committed }

  /**
   * @param edit Changes a copy. One that throws changes nothing.
   * @returns What the edit gave back, once it is stored.
   */
  update<T>(edit: (draft: StoredExtensions) => T): Promise<T> {
    const operation = this.tail.then(async () => {
      const draft = structuredClone(this.committed)
      const result = edit(draft)
      const next = content.parse(draft)
      try {
        await writeFileAtomic(this.path, JSON.stringify(next), { mode: fileMode })
      } catch (error) {
        throw failure('storage', error)
      }
      this.committed = next
      return result
    })
    this.tail = operation.then(() => {}, () => { /* The caller receives the original rejection. */ })
    return operation
  }
}
