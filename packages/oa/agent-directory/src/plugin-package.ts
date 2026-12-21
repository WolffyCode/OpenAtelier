/**
 * Agent plugin packages in Claude Code's layout: what one contains, and what an agent that loads it runs on its own.
 * Files are only read.
 * @module @openatelier/agent-directory/plugin-package
 */
import { createHash } from 'node:crypto'
import { readdir, readFile, stat } from 'node:fs/promises'
import { basename, join, relative, resolve, sep } from 'node:path'
import type { HookHandler, PartSupport, PluginContents, PluginHook, PluginItem, PluginPart } from '@openatelier/agent-contracts/extensions'
import { parse as parseYaml } from 'yaml'
import { type Fields, fieldsOf, hooksOf, listOf, readFields, type Run, serversOf, textOf, withoutKeys } from './parsing.ts'

/** A package as it is on disk now. */
export interface PluginPackage {
  readonly name: string
  readonly version?: string
  readonly description: string
  readonly contents: PluginContents
  /** What an agent that loads it runs without being asked. */
  readonly runs: readonly Run[]
  /** Changes with what the package runs on its own, the files of the package it names there included. */
  readonly fingerprint: string
}

const manifestFile = '.claude-plugin/plugin.json'
const skillFile = 'SKILL.md'
const markdown = '.md'
/** A file a command writes to, such as its log, changes as it runs. */
const redirection = />\s*\\?["']?$/u
const packageRoot = /\$\{?CLAUDE_PLUGIN_ROOT\}?\/([^\s"'\\`;|&)]+)/gu
const handlers: Readonly<Record<string, HookHandler>> = {
  command: 'command', http: 'http', mcp_tool: 'mcp-tool', prompt: 'prompt', agent: 'agent',
}

function unusable(reason: string): Error {
  return /* plain-error: The reason is shown beside the package. */ new Error(reason)
}

async function isDirectory(path: string): Promise<boolean> {
  const stats = await stat(path).catch(() => undefined)
  return stats?.isDirectory() === true
}

/** Resolves a path a manifest names, which must stay in the package. */
function inside(root: string, path: string): string {
  const target = resolve(root, path)
  if (target !== root && !target.startsWith(root + sep)) throw unusable(`${path} is outside the plugin`)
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
    throw unusable(`${relative(root, path)} cannot be read`)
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
      throw unusable(`${relative(root, path)} cannot be read`)
    }
    if (content) found.push(content)
    else if (isNamed) throw unusable(`${relative(root, path)} is missing`)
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

/** A Markdown file of a package with the fields at its head. */
interface Document { readonly path: string; readonly head: Fields; readonly body: string }

async function documentAt(path: string): Promise<Document> {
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

/** Lists the Markdown files below a directory, or the file itself. A place that is not there has none. */
async function markdownIn(path: string): Promise<string[]> {
  if (path.endsWith(markdown)) return [path]
  const entries = await readdir(path, { recursive: true, withFileTypes: true }).catch(() => [])
  return entries.filter(entry => entry.isFile() && entry.name.endsWith(markdown)).map(entry => join(entry.parentPath, entry.name)).sort()
}

function pathsOf(root: string, part: unknown): string[] {
  const items = typeof part === 'string' ? [part] : listOf(part)
  return items.filter(item => typeof item === 'string').map(item => inside(root, item))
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

async function commandsOf(root: string, manifest: Fields): Promise<PluginItem[]> {
  const items: PluginItem[] = []
  for (const place of new Set([join(root, 'commands'), ...pathsOf(root, manifest.commands)])) {
    for (const path of await markdownIn(place)) {
      const name = path === place ? basename(path, markdown) : relative(place, path).slice(0, -markdown.length).split(sep).join(':')
      items.push({ ...itemOf(await documentAt(path), name), name })
    }
  }
  const named = typeof manifest.commands === 'object' && !Array.isArray(manifest.commands) ? fieldsOf(manifest.commands) : {}
  return [...items, ...Object.entries(named).map(([name, command]) => ({ name, description: textOf(fieldsOf(command).description) ?? '' }))]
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

/** The files of the package its commands name, by content, so a script changed behind the same command shows. */
async function namedFiles(root: string, declarations: string): Promise<string[]> {
  const read = [...declarations.matchAll(packageRoot)].filter(({ index }) => !redirection.test(declarations.slice(0, index)))
  const paths = [...new Set(read.map(match => match[1] ?? ''))].sort()
  return Promise.all(paths.map(async (path) => {
    const content = await readFile(inside(root, path)).catch(() => undefined)
    return JSON.stringify([path, content === undefined ? null : createHash('sha256').update(content).digest('hex')])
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

/** Fills in the package's directory and the variables of this process, as an agent that loads plugins does. */
function expanded(root: string, value: unknown): string {
  return String(value).replaceAll(/\$\{?CLAUDE_PLUGIN_ROOT\}?/gu, () => root)
    .replaceAll(/\$\{(\w+)(?::-([^}]*))?\}/gu, (_whole, name: string, fallback: string | undefined) => process.env[name] ?? fallback ?? '')
}

/** Reads the MCP servers of a package on their own.
 * @param root Real path of the package.
 * @returns Its MCP servers by name, for an agent that cannot load the package itself.
 * @throws As `readPluginPackage`.
 */
export async function readPluginServers(root: string): Promise<Record<string, PluginServer>> {
  const manifest = await readFields(join(root, manifestFile)) ?? {}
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
  if (!await isDirectory(root)) throw unusable('The directory is missing')
  let manifest: Fields
  try {
    manifest = await readFields(join(root, manifestFile)) ?? {}
  } catch {
    throw unusable(`${manifestFile} is not valid JSON`)
  }
  const declarations = await declarationsOf(root, manifest, listed)
  const skills = await skillsOf(root, manifest)
  const skillHooks = skills.map(skill => ({ name: itemOf(skill, basename(join(skill.path, '..'))).name, events: fieldsOf(skill.head.hooks) }))
  const servers = declarations.servers.flatMap(serversOf)
  const languageServers = declarations.languageServers.flatMap(Object.entries)
  const has = (directory: string): Promise<boolean> => isDirectory(join(root, directory))
  const other: PluginPart[] = [
    ...languageServers.length > 0 ? ['lsp-servers' as const] : [],
    ...await has('output-styles') || manifest.outputStyles !== undefined ? ['output-styles' as const] : [],
    ...await has('bin') ? ['programs' as const] : [],
  ]
  const contents: PluginContents = {
    skills: skills.map(skill => itemOf(skill, basename(join(skill.path, '..')))),
    commands: await commandsOf(root, manifest), agents: await agentsOf(root, manifest),
    hooks: [...declarations.hooks, ...skillHooks.map(({ events }) => events)].flatMap(hookList),
    mcpServers: servers.map(({ name, command }) => ({ name, description: command })), other,
  }
  const isEmpty = partsIn(contents).length === 0 && declarations.monitors.length === 0
  if (isEmpty && Object.keys(manifest).length === 0) throw unusable('The directory holds no plugin')
  const runs: Run[] = [
    ...declarations.hooks.flatMap(hooksOf),
    ...skillHooks.flatMap(({ name, events }) => hooksOf(events).map(run => ({ ...run, name: `${name}: ${run.name}` }))),
    ...servers,
    ...languageServers.map(([name, server]): Run => ({ kind: 'command', name, command: commandLine(server) })),
    ...declarations.monitors.map((monitor): Run => ({ kind: 'command', name: String(fieldsOf(monitor).name), command: commandLine(monitor) })),
  ]
  const version = textOf(manifest.version)
  const material = JSON.stringify([declarations, skillHooks])
  const fingerprint = createHash('sha256').update(material).update((await namedFiles(root, material)).join('\n')).digest('hex')
  return {
    name: textOf(manifest.name) ?? basename(root), ...version === undefined ? {} : { version },
    description: textOf(manifest.description) ?? '', contents, runs, fingerprint,
  }
}

function commandLine(declaration: unknown): string {
  const { command, args } = fieldsOf(declaration)
  return withoutKeys([command, ...listOf(args)].join(' '))
}
