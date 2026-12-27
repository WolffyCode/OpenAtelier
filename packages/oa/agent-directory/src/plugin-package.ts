/**
 * Agent plugin packages in Claude Code's layout: what one contains, and what an agent that loads it runs on its own.
 * Files are only read.
 * @module @openatelier/agent-directory/plugin-package
 */
import { readdir, readFile, stat } from 'node:fs/promises'
import { basename, join, relative, resolve, sep } from 'node:path'
import type {
  HookHandler, PartSupport, PluginAllowance, PluginContents, PluginHook, PluginItem, PluginPart,
} from '@openatelier/agent-contracts/extensions'
import { withoutKeys } from '@openatelier/backend-contract'
import { parse as parseYaml } from 'yaml'
import { type Fields, fieldsOf, handedTo, hooksOf, listOf, readFields, type Run, serversOf, textOf } from './parsing.ts'

/** A package as it is on disk now. */
export interface PluginPackage {
  readonly name: string
  readonly version?: string
  readonly description: string
  readonly contents: PluginContents
  /** What an agent that loads it runs without being asked, or once a command or skill of it is used. */
  readonly runs: readonly Run[]
  /** Commands and skills that let the agent use tools without asking. */
  readonly allows: readonly PluginAllowance[]
}

/** A package that cannot be used. The message says why, for the user. */
export class UnusablePackage extends /* plain-error: The reason is shown beside the package. */ Error {
  /**
   * @param message Why.
   * @param why The kind of reason.
   */
  constructor(message: string, readonly why: 'unusable' | 'too-large' | 'name-taken' = 'unusable') {
    super(message)
  }
}

/** Claude Code's, and that of Codex, which says the same of the parts read here. The first one there counts. */
const manifestFiles = ['.claude-plugin/plugin.json', '.codex-plugin/plugin.json'] as const
const skillFile = 'SKILL.md'
const markdown = '.md'
/** Commands in a command or skill that run as soon as it is used, before the agent reads it. */
const inlineCommand = /(?<=^|\s)!`([^`]+)`|^```!\s*\n(.*?)^```/gmsu
const handlers: Readonly<Record<string, HookHandler>> = {
  command: 'command', http: 'http', mcp_tool: 'mcp-tool', prompt: 'prompt', agent: 'agent',
}

async function isDirectory(path: string): Promise<boolean> {
  const stats = await stat(path).catch(() => undefined)
  return stats?.isDirectory() === true
}

/** Resolves a path a manifest names, which must stay in the package. */
function inside(root: string, path: string): string {
  const target = resolve(root, path)
  if (target !== root && !target.startsWith(root + sep)) throw new UnusablePackage(`${path} is outside the plugin`)
  return target
}

/** A manifest gives one item or a list of them. */
function itemsOf(part: unknown): readonly unknown[] {
  if (part === undefined) return []
  return Array.isArray(part) ? listOf(part) : [part]
}

/** Commands that run in the background for as long as the plugin is loaded. */
async function monitorsOf(root: string, manifest: Fields): Promise<readonly unknown[]> {
  const given = manifest.monitors ?? fieldsOf(manifest.experimental).monitors
  if (Array.isArray(given)) return listOf(given)
  const path = inside(root, textOf(given) ?? 'monitors/monitors.json')
  const text = await readFile(path, 'utf8').catch(() => undefined)
  if (text === undefined) return []
  try {
    return listOf(JSON.parse(text))
  } catch {
    throw new UnusablePackage(`${relative(root, path)} cannot be read`)
  }
}

/** Reads one part of a package that is given in a manifest, in files the manifest names, or in the standard file. */
async function declared(root: string, standardFile: string, ...parts: readonly unknown[]): Promise<Fields[]> {
  const found: Fields[] = []
  const files = new Set<string>()
  const add = async (path: string, isNamed: boolean): Promise<void> => {
    if (files.has(path)) return
    files.add(path)
    let content: Fields | undefined
    try {
      content = await readFields(path)
    } catch {
      throw new UnusablePackage(`${relative(root, path)} cannot be read`)
    }
    if (content) found.push(content)
    else if (isNamed) throw new UnusablePackage(`${relative(root, path)} is missing`)
  }
  await add(join(root, standardFile), false)
  for (const item of parts.flatMap(itemsOf)) {
    if (typeof item === 'string') await add(inside(root, item), true)
    else found.push(fieldsOf(item))
  }
  return found
}

/** What a package declares that runs by itself, as its files give it. */
interface Declarations {
  readonly hooks: readonly Fields[]
  readonly servers: readonly Fields[]
  readonly languageServers: readonly Fields[]
  readonly monitors: readonly unknown[]
}

async function declarationsOf(root: string, manifest: Fields, listed: Fields): Promise<Declarations> {
  const hooks = await declared(root, 'hooks/hooks.json', manifest.hooks, listed.hooks)
  const servers = await declared(root, '.mcp.json', manifest.mcpServers, listed.mcpServers)
  return {
    // A manifest may give the events without the `hooks` around them, and a server file the servers without `mcpServers`.
    hooks: hooks.map(file => fieldsOf('hooks' in file ? file.hooks : file)),
    servers: servers.map(file => fieldsOf('mcpServers' in file ? file.mcpServers : file)),
    languageServers: await declared(root, '.lsp.json', manifest.lspServers, listed.lspServers),
    monitors: await monitorsOf(root, manifest),
  }
}

/** A Markdown file with the fields at its head. */
export interface Document { readonly path: string; readonly head: Fields; readonly body: string }

/** Reads a Markdown file as Claude Code reads commands, skills and agents.
 * @param path The file.
 * @returns It with the fields at its head, none when they cannot be read.
 */
export async function documentAt(path: string): Promise<Document> {
  const text = await readFile(path, 'utf8')
  const match = /^---\r?\n(.*?)\r?\n---(?:\r?\n|$)/su.exec(text)
  if (!match) return { path, head: {}, body: text }
  let head: unknown
  try {
    head = parseYaml(match[1] ?? '')
  } catch {
    // Claude Code reads such a file without its fields.
    head = {}
  }
  return { path, head: fieldsOf(head), body: text.slice(match[0].length) }
}

function itemOf({ head, body }: Document, name: string): PluginItem {
  const firstLine = body.split('\n').map(line => line.replace(/^#+\s*/u, '').trim()).find(line => line !== '')
  return { name: textOf(head.name) ?? name, description: textOf(head.description) ?? firstLine ?? '' }
}

/** Finds what a place defines in Markdown.
 * @param path A directory, or one file.
 * @returns The Markdown files below it, or the file itself. A place that is not there has none.
 */
export async function markdownIn(path: string): Promise<string[]> {
  if (path.endsWith(markdown)) return [path]
  const entries = await readdir(path, { recursive: true, withFileTypes: true }).catch(() => [])
  return entries.filter(entry => entry.isFile() && entry.name.endsWith(markdown)).map(entry => join(entry.parentPath, entry.name)).sort()
}

function pathsOf(root: string, part: unknown): string[] {
  const items = typeof part === 'string' ? [part] : listOf(part)
  return items.filter(item => typeof item === 'string').map(item => inside(root, item))
}

async function manifestOf(root: string): Promise<Fields> {
  for (const file of manifestFiles) {
    try {
      const manifest = await readFields(join(root, file))
      if (manifest) return manifest
    } catch {
      throw new UnusablePackage(`${file} is not valid JSON`)
    }
  }
  return {}
}

async function skillsOf(root: string, manifest: Fields): Promise<Document[]> {
  const found: Document[] = []
  for (const place of new Set([root, join(root, 'skills'), ...pathsOf(root, manifest.skills)])) {
    const names = place === root ? [] : await readdir(place).catch(() => [])
    for (const file of [join(place, skillFile), ...names.sort().map(name => join(place, name, skillFile))]) {
      if ((await stat(file).catch(() => undefined))?.isFile()) found.push(await documentAt(file))
    }
  }
  return found
}

/** A command or skill under the name it is used by. */
interface Called extends Document { readonly name: string }

async function commandsOf(root: string, manifest: Fields): Promise<Called[]> {
  const found: Called[] = []
  for (const place of new Set([join(root, 'commands'), ...pathsOf(root, manifest.commands)])) {
    for (const path of await markdownIn(place)) {
      const name = path === place ? basename(path, markdown) : relative(place, path).slice(0, -markdown.length).split(sep).join(':')
      found.push({ ...await documentAt(path), name })
    }
  }
  const named = typeof manifest.commands === 'object' && !Array.isArray(manifest.commands) ? fieldsOf(manifest.commands) : {}
  for (const [name, given] of Object.entries(named)) {
    const { source, content, description, allowedTools } = fieldsOf(given)
    const written = typeof source === 'string' ? await documentAt(inside(root, source)) : { path: root, head: {}, body: textOf(content) ?? '' }
    const head = { ...written.head, ...withGiven({ description, 'allowed-tools': allowedTools }) }
    found.push({ ...written, head, name })
  }
  return found
}

function withGiven(fields: Fields): Fields {
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined))
}

/** What runs as soon as a command or skill is used. */
function inlineRuns({ name, body }: Called): Run[] {
  return Array.from(body.matchAll(inlineCommand), ([, line, block]): Run => (
    { kind: 'command', name, command: withoutKeys((line ?? block ?? '').trim()) }
  ))
}

function allowanceOf({ name, head }: Called): PluginAllowance[] {
  const given = head['allowed-tools']
  const tools = Array.isArray(given) ? listOf(given).map(String).join(', ') : textOf(given)
  return tools === undefined || tools === '' ? [] : [{ name, tools }]
}

/** Programs of a package go before those of the same name when the agent runs a command. */
async function programsOf(root: string): Promise<Run[]> {
  const names = await readdir(join(root, 'bin')).catch(() => [])
  return names.sort().map(name => ({ kind: 'command', name: `bin/${name}`, command: `\${CLAUDE_PLUGIN_ROOT}/bin/${name}` }))
}

async function agentsOf(root: string, manifest: Fields): Promise<PluginItem[]> {
  const files = await Promise.all([...new Set([join(root, 'agents'), ...pathsOf(root, manifest.agents)])].map(markdownIn))
  return Promise.all(files.flat().map(async path => itemOf(await documentAt(path), basename(path, markdown))))
}

function hookList(events: Fields): PluginHook[] {
  return Object.entries(events).flatMap(([event, groups]) => listOf(groups).map(fieldsOf).flatMap((group) => {
    const matcher = textOf(group.matcher)
    return listOf(group.hooks).map(fieldsOf).map(({ type }): PluginHook => ({
      event, ...matcher === undefined ? {} : { matcher }, handler: handlers[String(type)] ?? 'command',
    }))
  }))
}

function partsIn(contents: PluginContents): PluginPart[] {
  const listed: readonly (readonly [PluginPart, readonly unknown[]])[] = [
    ['skills', contents.skills], ['commands', contents.commands], ['agents', contents.agents], ['hooks', contents.hooks],
    ['mcp-servers', contents.mcpServers],
  ]
  return [...listed.filter(([, items]) => items.length > 0).map(([part]) => part), ...contents.other]
}

/** Tells how an agent takes a package.
 * @param contents What the package has.
 * @param support What an agent takes.
 * @returns How the agent takes each part the package has.
 */
export function reachOf(contents: PluginContents, support: readonly PartSupport[]): PartSupport[] {
  return partsIn(contents).map(part => support.find(entry => entry.part === part) ?? { part, support: 'unsupported' })
}

/** An MCP server of a package, ready to be given to an agent. */
export type PluginServer =
  | { type: 'stdio'; command: string; args: string[]; env: Record<string, string> }
  | { type: 'http' | 'sse'; url: string; headers: Record<string, string> }

/** Fills in the package's directory and the defaults. This process holds keys a package has no business with, so another
 * variable stays as it is written, as an agent leaves one it does not know. */
function expanded(root: string, value: unknown): string {
  return String(value).replaceAll(/\$\{?CLAUDE_PLUGIN_ROOT\}?/gu, () => root)
    .replaceAll(/\$\{\w+:-([^}]*)\}/gu, (_whole, fallback: string) => fallback)
}

/** Agents take few characters in a server's name, and `_` separates the parts of one.
 * @param name Name of a plugin or of one of its servers.
 * @returns It as such a part.
 */
export function plainName(name: string): string {
  return name.replaceAll(/[^a-z0-9-]/giu, '-')
}

/** Reads the MCP servers of a package on their own.
 * @param root Real path of the package.
 * @returns Its MCP servers by name, for an agent that cannot load the package itself.
 * @throws As `readPluginPackage`.
 */
export async function readPluginServers(root: string): Promise<Record<string, PluginServer>> {
  const manifest = await manifestOf(root)
  const { servers } = await declarationsOf(root, manifest, {})
  const texts = (value: unknown) => Object.fromEntries(Object.entries(fieldsOf(value)).map(([name, text]) => [name, expanded(root, text)]))
  return Object.fromEntries(servers.flatMap(Object.entries).map(([name, value]): [string, PluginServer] => {
    const { type, command, args, env, url, headers } = fieldsOf(value)
    if (command === undefined) return [name, { type: type === 'sse' ? 'sse' : 'http', url: expanded(root, url), headers: texts(headers) }]
    return [name, { type: 'stdio', command: expanded(root, command), args: listOf(args).map(item => expanded(root, item)), env: texts(env) }]
  }))
}

/** Reads a package without running any of it.
 * @param root Real path of the package.
 * @param listed Its entry in a marketplace, which may add to its manifest.
 * @returns What it contains and runs.
 * @throws When it is no plugin, or part of it cannot be read. The message says which, for the user.
 */
export async function readPluginPackage(root: string, listed: Fields = {}): Promise<PluginPackage> {
  if (!await isDirectory(root)) throw new UnusablePackage('The directory is missing')
  const manifest = await manifestOf(root)
  const declarations = await declarationsOf(root, manifest, listed)
  const skills = await skillsOf(root, manifest)
  const commands = await commandsOf(root, manifest)
  const skillItems = skills.map(skill => itemOf(skill, basename(join(skill.path, '..'))))
  const called = [...commands, ...skills.map((skill, index) => ({ ...skill, name: skillItems[index]?.name ?? '' }))]
  const programs = await programsOf(root)
  const statusLine = textOf(fieldsOf((await settingsOf(root)).subagentStatusLine).command)
  const servers = declarations.servers.flatMap(serversOf)
  const serverNames = servers.filter(({ kind }) => kind === 'mcp-server').map(({ name }) => plainName(name))
  if (new Set(serverNames).size !== serverNames.length) throw new UnusablePackage('Two of its MCP servers have names that cannot be told apart')
  const languageServers = declarations.languageServers.flatMap(Object.entries)
  const has = (directory: string): Promise<boolean> => isDirectory(join(root, directory))
  const other: PluginPart[] = [
    ...languageServers.length > 0 ? ['lsp-servers' as const] : [],
    ...await has('output-styles') || manifest.outputStyles !== undefined ? ['output-styles' as const] : [],
    ...programs.length > 0 ? ['programs' as const] : [],
  ]
  const contents: PluginContents = {
    skills: skillItems, commands: commands.map(command => ({ ...itemOf(command, command.name), name: command.name })),
    agents: await agentsOf(root, manifest),
    hooks: [...declarations.hooks, ...called.map(({ head }) => fieldsOf(head.hooks))].flatMap(hookList),
    mcpServers: servers.filter(({ kind }) => kind === 'mcp-server').map(({ name, command }) => ({ name, description: command })), other,
  }
  const isEmpty = partsIn(contents).length === 0 && declarations.monitors.length === 0
  if (isEmpty && Object.keys(manifest).length === 0) throw new UnusablePackage('The directory holds no plugin')
  const runs: Run[] = [
    ...declarations.hooks.flatMap(hooksOf),
    ...called.flatMap(({ name, head }) => hooksOf(head.hooks).map(run => ({ ...run, name: `${name}: ${run.name}` }))),
    ...servers,
    ...languageServers.map(([name, server]): Run => ({ kind: 'command', name, command: commandLine(server), ...handedTo(fieldsOf(server)) })),
    ...declarations.monitors.map((monitor): Run => ({ kind: 'command', name: String(fieldsOf(monitor).name), command: commandLine(monitor) })),
    ...statusLine === undefined ? [] : [{ kind: 'command' as const, name: 'subagentStatusLine', command: withoutKeys(statusLine) }],
    ...called.flatMap(inlineRuns), ...programs,
  ]
  const version = textOf(manifest.version)
  return {
    name: textOf(manifest.name) ?? basename(root), ...version === undefined ? {} : { version },
    description: textOf(manifest.description) ?? '', contents, runs, allows: called.flatMap(allowanceOf),
  }
}

/** A single skill as it is on disk now. */
export type SkillPackage = Pick<PluginPackage, 'name' | 'description' | 'runs' | 'allows'>

/** Reads a single skill without running any of it.
 * @param root Real path of its directory.
 * @returns What it is, what runs as soon as it is used, and what it allows.
 * @throws When the directory holds no skill. The message says so, for the user.
 */
export async function readSkillPackage(root: string): Promise<SkillPackage> {
  const file = join(root, skillFile)
  if (!(await stat(file).catch(() => undefined))?.isFile()) throw new UnusablePackage(`There is no ${skillFile} in the directory`)
  const skill = await documentAt(file)
  const { name, description } = itemOf(skill, basename(root))
  const called = { ...skill, name }
  return { name, description, runs: [...hooksOf(skill.head.hooks), ...inlineRuns(called)], allows: allowanceOf(called) }
}

async function settingsOf(root: string): Promise<Fields> {
  try {
    return await readFields(join(root, 'settings.json')) ?? {}
  } catch {
    throw new UnusablePackage('settings.json cannot be read')
  }
}

function commandLine(declaration: unknown): string {
  const { command, args } = fieldsOf(declaration)
  return withoutKeys([command, ...listOf(args)].join(' '))
}
