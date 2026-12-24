/** What this Host tells windows of its computer: facts to show, and a text for whoever looks into a fault. */
import { execFile } from 'node:child_process'
import { homedir, hostname } from 'node:os'
import { promisify } from 'node:util'
import type { Context } from '@deepseek-ai/cordis'
import { collectEnvironment } from '@deepseek-ai/dsh-host-environment'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { recentErrors } from './recent-errors.ts'
import type { HostComputer } from './types.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    localHostComputer: LocalHostComputer
  }
}

const SCUTIL = '/usr/sbin/scutil'
const QUERY_TIMEOUT_MS = 5000
const QUERY_MAX_OUTPUT_BYTES = 65_536
const SECONDS_PER_MINUTE = 60

/**
 * The name the user gave this computer: a Mac's from its settings, elsewhere the network's.
 * @returns the name, without the `.local` the network adds.
 */
export async function computerName(): Promise<string> {
  const networkName = hostname().replace(/\.local$/iu, '')
  if (process.platform !== 'darwin') return networkName
  try {
    const { stdout } = await promisify(execFile)(SCUTIL, ['--get', 'ComputerName'], { timeout: QUERY_TIMEOUT_MS })
    return stdout.trim() || networkName
  } catch (_error) {
    // A Mac nobody has named has no such entry; the network's name says the same.
    return networkName
  }
}

/** Answers windows about the computer. The facts are read once, as none changes while the Host runs. */
export class LocalHostComputer extends TypertRemoteService {
  private readonly closing = new AbortController()
  private facts: Promise<HostComputer> | undefined

  /**
   * @param ctx - Host plugin context.
   * @param dataFolder - absolute application data directory.
   */
  constructor(ctx: Context, private readonly dataFolder: string) {
    super(ctx, 'localHostComputer')
    ctx.effect(() => () => { this.closing.abort() }, 'hosts: reading the computer')
  }

  /**
   * Read the system, processor, memory, version and data folder.
   * @returns the facts that could be read.
   */
  @Remote
  describe(): Promise<HostComputer> {
    this.facts ??= this.read()
    return this.facts
  }

  /**
   * Write what helps to find a fault: version, system, how long the Host has run and its recent errors. An error is
   * told by its plugin, code and place in the program only, because messages can quote conversations, keys, addresses
   * and the output of commands. The computer's name is left out, as it often is the user's.
   * @returns lines of plain text.
   */
  @Remote
  async diagnostics(): Promise<string> {
    const { version, system, systemVersion, processor, memoryBytes } = await this.describe()
    const errors = recentErrors(this.ctx.logger.buffer, homedir())
    return [
      `Host: OpenAtelier ${version ?? 'unknown'}, ${process.env.OA_CHANNEL ?? 'unknown channel'}, Node ${process.versions.node}`,
      `System: ${system} ${systemVersion ?? ''} ${process.arch}`,
      `Processor: ${processor ?? 'unknown'}`,
      `Memory: ${memoryBytes === undefined ? 'unknown' : `${String(memoryBytes)} bytes`}`,
      `Running for: ${String(Math.floor(process.uptime() / SECONDS_PER_MINUTE))} min`,
      `Recent errors: ${errors.length === 0 ? 'none' : ''}`,
      ...errors.map(line => `  ${line}`),
    ].map(line => line.trimEnd()).join('\n')
  }

  private async read(): Promise<HostComputer> {
    const environment = await collectEnvironment({
      timeoutMillis: QUERY_TIMEOUT_MS, maxOutputBytes: QUERY_MAX_OUTPUT_BYTES, signal: this.closing.signal,
    })
    const facts = {
      version: process.env.DSH_USER_AGENT_VERSION,
      systemVersion: environment.os_version_full ?? environment.os_version?.split(' ').at(-1),
      processor: environment.cpu_model, memoryBytes: environment.memory_total_bytes,
    }
    const known = Object.fromEntries(Object.entries(facts).filter(([, value]) => value !== undefined))
    return { ...known, system: environment.os_name, dataFolder: this.dataFolder, homeFolder: homedir() }
  }
}
