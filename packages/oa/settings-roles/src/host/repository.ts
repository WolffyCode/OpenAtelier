/** What a repository brings for agents: skills, MCP servers and agents of its own. The files are only read. */
import { createHash } from 'node:crypto'
import { readdir } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import type { DirectoryRoles } from '@openatelier/agent-contracts/roles'
import { fieldsOf, readFields, serversOf, textOf } from '@openatelier/agent-directory/parsing'
import { documentAt, markdownIn } from '@openatelier/agent-directory/plugin-package'
import type { RepositoryItem } from '../types.ts'

const SKILL_FOLDERS = ['.claude/skills', '.agents/skills'] as const
const SKILL_FILE = 'SKILL.md'
const AGENT_FOLDER = '.claude/agents'
const SERVER_FILE = '.mcp.json'

type Choices = Pick<DirectoryRoles, 'leftOut' | 'agreed'>

async function skillsIn(root: string): Promise<{ name: string; description: string }[]> {
  const folders = await Promise.all(SKILL_FOLDERS.map(async (folder) => {
    const entries = await readdir(join(root, folder)).catch(() => [])
    return entries.map(entry => join(root, folder, entry, SKILL_FILE))
  }))
  // One that cannot be read is none for an agent either.
  const documents = await Promise.all(folders.flat().map(path => documentAt(path).catch(() => undefined)))
  const found = documents.flatMap(document => (document === undefined ? [] : [{
    name: textOf(document.head.name) ?? basename(dirname(document.path)), description: textOf(document.head.description) ?? '',
  }]))
  return [...new Map(found.map(skill => [skill.name, skill])).values()]
}

async function agentsIn(root: string): Promise<{ name: string; description: string }[]> {
  const documents = await Promise.all((await markdownIn(join(root, AGENT_FOLDER))).map(path => documentAt(path).catch(() => undefined)))
  return documents.flatMap((document) => {
    const name = textOf(document?.head.name)
    return name === undefined ? [] : [{ name, description: textOf(document?.head.description) ?? '' }]
  })
}

/** Changes with anything a server is started with, keys included, which are not told by it. */
function fingerprintOf(name: string, declaration: unknown): string {
  return createHash('sha256').update(JSON.stringify([name, declaration])).digest('hex')
}

async function serversIn(root: string, agreed: readonly string[]): Promise<{ name: string; run: NonNullable<RepositoryItem['run']> }[]> {
  // A file that is none declares no server for an agent either.
  const file = await readFields(join(root, SERVER_FILE)).catch(() => undefined)
  return Object.entries(fieldsOf(file?.mcpServers)).map(([name, declaration]) => {
    const fingerprint = fingerprintOf(name, declaration)
    const command = serversOf({ [name]: declaration }).map(run => run.command).join('\n')
    return { name, run: { command, fingerprint, isAgreed: agreed.includes(fingerprint) } }
  })
}

/**
 * Read what a repository brings.
 * @param root - its directory.
 * @param choices - what the user decided about it.
 * @returns skills, then servers, then agents.
 */
export async function repositoryItems(root: string, { leftOut, agreed }: Choices): Promise<readonly RepositoryItem[]> {
  const [skills, servers, agents] = await Promise.all([skillsIn(root), serversIn(root, agreed), agentsIn(root)])
  const itemOf = (kind: RepositoryItem['kind'], name: string, description: string): RepositoryItem => {
    const id = `${kind}/${name}`
    return { id, kind, name, description, isLeftOut: leftOut.includes(id) }
  }
  return [
    ...skills.map(({ name, description }) => itemOf('skill', name, description)),
    ...servers.map(({ name, run }) => ({ ...itemOf('mcp', name, ''), run })),
    ...agents.map(({ name, description }) => itemOf('agent', name, description)),
  ]
}
