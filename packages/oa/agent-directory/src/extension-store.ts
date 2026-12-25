/** Agent plugins, skills, MCP servers, instructions and roles as the user set them, in one private file. Secrets are elsewhere. */
import { mkdir, readFile } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { McpServerId, PluginId, SkillId } from '@openatelier/agent-contracts/extensions'
import type { RoleId, RolePicture } from '@openatelier/agent-contracts/roles'
import { z } from 'zod'
import { failure } from './failures.ts'
import { FIRST_ROLE } from './first-role.ts'
import { Changes } from './subscriptions.ts'

const directoryMode = 0o700
const fileMode = 0o600
const formatVersion = 1
const variables = z.array(z.discriminatedUnion('secret', [
  z.strictObject({ name: z.string().min(1), secret: z.literal(false), value: z.string() }),
  z.strictObject({ name: z.string().min(1), secret: z.literal(true) }),
]))
const market = z.strictObject({
  sourceId: z.string().min(1), entryId: z.string().min(1), title: z.string().min(1), description: z.string(),
  author: z.string().exactOptional(), page: z.string().exactOptional(), version: z.string(), revision: z.string().min(1),
})
/** What a copy was made from: a directory the user chose, or what a market fetched. */
const copied = {
  name: z.string().min(1), path: z.string().refine(isAbsolute).exactOptional(), market: market.exactOptional(),
  /** The content the user agreed to, of which there is a copy. */
  fingerprint: z.string(),
}
const hasOneOrigin = (entry: { path?: string; market?: object }): boolean => (entry.path === undefined) !== (entry.market === undefined)
const need = z.strictObject({
  name: z.string().min(1), isSecret: z.boolean(), isRequired: z.boolean(), description: z.string().exactOptional(),
  template: z.string().exactOptional(),
})
const pluginId = z.string().min(1).transform(value => brandString<PluginId>(value))
const skillId = z.string().min(1).transform(value => brandString<SkillId>(value))
const mcpServerId = z.string().min(1).transform(value => brandString<McpServerId>(value))
const roleId = z.string().min(1).transform(value => brandString<RoleId>(value))
const localized = z.union([z.string(), z.object({ en: z.string() }).catchall(z.string())])
const pictures = ['general', 'review', 'writing', 'pages'] as const satisfies readonly RolePicture[]
const role = z.strictObject({
  id: roleId, name: localized, description: localized, prompt: localized, picture: z.enum(pictures).exactOptional(),
  skillIds: z.array(skillId), mcpServerIds: z.array(mcpServerId), pluginIds: z.array(pluginId),
})
const assignments = z.array(z.strictObject({ cliId: z.string().min(1), providerId: z.string().min(1).exactOptional(), roleId }))
const directoryRoles = z.strictObject({
  path: z.string().refine(isAbsolute), assignments, leftOut: z.array(z.string().min(1)), agreed: z.array(z.string().min(1)),
})
const firstRoles = (): z.output<typeof role>[] => [role.parse(FIRST_ROLE)]
const content = z.strictObject({
  formatVersion: z.literal(formatVersion),
  plugins: z.array(z.strictObject({
    id: pluginId, ...copied, enabled: z.boolean(),
    /** What the copy's directory is called, which names a plugin that gives itself no name; the last part of `path` when absent. */
    folder: z.string().min(1).exactOptional(),
  }).refine(hasOneOrigin)),
  /** Absent in a file from before there were any. */
  skills: z.array(z.strictObject({
    id: skillId, ...copied,
  }).refine(hasOneOrigin)).default([]),
  mcpServers: z.array(z.strictObject({
    id: mcpServerId, name: z.string().min(1), enabled: z.boolean(),
    transport: z.discriminatedUnion('type', [
      z.strictObject({ type: z.literal('stdio'), command: z.string().min(1), args: z.array(z.string()), variables }),
      z.strictObject({ type: z.enum(['http', 'sse']), url: z.string(), variables }),
    ]),
    market: market.exactOptional(), needs: z.array(need).exactOptional(),
  })),
  instructions: z.string(),
  /** Absent in a file from before there were any. */
  roles: z.array(role).min(1).default(firstRoles),
  defaultRoleId: roleId.default(FIRST_ROLE.id),
  /** Who has which role in every directory, and what is set for single ones. */
  assignments: assignments.default([]),
  directories: z.array(directoryRoles).default([]),
})

/** Everything stored. */
export type StoredExtensions = z.output<typeof content>

/** @returns What there is before the user adds or sets anything. */
export function nothingStored(): StoredExtensions {
  return content.parse({ formatVersion, plugins: [], mcpServers: [], instructions: '' })
}

/**
 * Take out of the roles what is no longer there, and roles that are gone from whoever had them.
 * @param draft What is about to be stored.
 */
export function dropGone(draft: StoredExtensions): void {
  const isKept = (entries: readonly { readonly id: string }[]) => (id: string): boolean => entries.some(entry => entry.id === id)
  for (const kept of draft.roles) {
    kept.skillIds = kept.skillIds.filter(isKept(draft.skills))
    kept.mcpServerIds = kept.mcpServerIds.filter(isKept(draft.mcpServers))
    kept.pluginIds = kept.pluginIds.filter(isKept(draft.plugins))
  }
  const hasRole = isKept(draft.roles)
  for (const place of [draft, ...draft.directories]) place.assignments = place.assignments.filter(assignment => hasRole(assignment.roleId))
}

/** The file has one writer: the Host that holds the lock of the Session index beside it. */
export class ExtensionStore {
  private tail = Promise.resolve()
  /** Tells of everything stored, once {@link state} has it. */
  readonly changes = new Changes()

  private constructor(readonly path: string, private committed: StoredExtensions) {}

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
      return new ExtensionStore(path, nothingStored())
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
      dropGone(draft)
      const next = content.parse(draft)
      try {
        await writeFileAtomic(this.path, JSON.stringify(next), { mode: fileMode })
      } catch (error) {
        throw failure('storage', error)
      }
      this.committed = next
      this.changes.publish()
      return result
    })
    this.tail = operation.then(() => {}, () => { /* The caller receives the original rejection. */ })
    return operation
  }
}
