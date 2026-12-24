/**
 * Puts checked packages into the profile, replaces them by newer ones and takes them out, through the harness's package
 * manager. The package in use is kept, so that a newer one that fails makes room for it again.
 * @module
 */
import { randomUUID } from 'node:crypto'
import { mkdir, readdir, rm } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import { brandString } from '@deepseek-ai/dsh-brand'
import type {
  ChangeResult, InstallBundleOptions, PluginInstallCancellation, PluginInstallProgress, PluginInstallRequestId,
} from '@deepseek-ai/dsh-plugin-manager/types'
import type { DeclaredIcon, PluginOrigin } from '../types.ts'
import { fitsThisApi } from './api-version.ts'
import { readInstalled, type InstalledFiles, type InstalledSources } from './installed.ts'
import type { JobSteps } from './jobs.ts'
import { installCommands, type PluginManifest } from './manifest.ts'
import type { Installation, PluginRecords } from './records.ts'
import { sha256 } from './signature.ts'
import { assertDone, StepCancelled, StepFailure } from './steps.ts'

/** The package manager of the harness. */
export interface PackageManager extends InstalledSources {
  installBundle(spec: string, options: InstallBundleOptions): Promise<ChangeResult>
  cancelInstall(requestId: PluginInstallRequestId): Promise<PluginInstallCancellation>
  removeBundle(name: string): Promise<ChangeResult>
  setBundleEnabled(name: string, enabled: boolean): Promise<ChangeResult>
}

/** A package that was read and may be installed. */
export interface CheckedPackage {
  readonly manifest: PluginManifest
  readonly icon?: DeclaredIcon
  /** The file kept of it, or the folder it is used from. */
  readonly spec: string
  readonly origin: PluginOrigin
  readonly list?: string
}

/** What the installer is made from. */
export interface InstallerOptions {
  readonly manager: PackageManager
  readonly records: PluginRecords
  /** The profile's folder. */
  readonly profile: string
  /** Where packages are kept. */
  readonly packages: string
  readonly now: () => number
  readonly log: (message: string, error?: unknown) => void
}

const PACKAGE_FILE = /^[0-9a-f]{64}\.tgz$/u

/** Changes the profile, one change at a time. */
export class Installer {
  private changes: Promise<unknown> = Promise.resolve()
  private running: { readonly requestId: PluginInstallRequestId; readonly steps: JobSteps } | undefined

  /** @param options - the package manager, the records and the folders. */
  constructor(private readonly options: InstallerOptions) {}

  /** @returns the installed plugins, never as they are halfway through a change: an update takes the old version out first. */
  installed(): Promise<readonly InstalledFiles[]> {
    return this.exclusive(() => this.read())
  }

  /**
   * Keep a package's file.
   * @param content - its bytes.
   * @returns where it is.
   */
  async keep(content: Uint8Array): Promise<string> {
    const { packages } = this.options
    await mkdir(packages, { recursive: true, mode: 0o700 })
    const path = join(packages, `${sha256(content)}.tgz`)
    await writeFileAtomic(path, content, { mode: 0o600 })
    return path
  }

  /** Delete the kept packages no installed plugin uses, left over from ones that were only looked at. */
  async sweep(): Promise<void> {
    const { packages, records } = this.options
    const used = new Set(records.ids().map(id => records.of(id)?.spec))
    const names = await readdir(packages).catch((_error: unknown) => [] /* Nothing was kept yet. */)
    const unused = names.filter(name => PACKAGE_FILE.test(name)).map(name => join(packages, name)).filter(path => !used.has(path))
    await Promise.all(unused.map(path => rm(path, { force: true })))
  }

  /** The package manager says how far an installation is. @param progress - its phase. */
  observe({ requestId, phase }: PluginInstallProgress): void {
    if (phase === 'applying' && this.running?.requestId === requestId) this.running.steps.commit()
  }

  /**
   * Install a package, or put it in place of the version that is there.
   * @param taken - the package.
   * @param steps - the job.
   * @param approvesScripts - whether the user agreed to its commands.
   * @throws a {@link StepFailure}: nothing changed, or the version from before is back.
   */
  async install(taken: CheckedPackage, steps: JobSteps, approvesScripts: boolean): Promise<void> {
    const { openatelier: { api } } = taken.manifest
    if (!fitsThisApi(api)) throw new StepFailure('incompatible', api)
    const commands = installCommands(taken.manifest)
    if (commands.length > 0 && !approvesScripts) throw new StepFailure('scripts', commands.join('\n'))
    await this.exclusive(() => this.put(taken, steps, approvesScripts))
  }

  /**
   * Take a plugin out.
   * @param id - its package name.
   */
  async remove(id: string): Promise<void> {
    const { manager, records } = this.options
    await this.exclusive(async () => {
      assertDone(await manager.removeBundle(id))
      const before = records.of(id)
      await records.set(id, undefined)
      await this.discard(before)
    })
  }

  /**
   * Turn a plugin on or off. One that fails when it starts is turned off again and recorded as broken.
   * @param id - its package name.
   * @param isEnabled - on or off.
   */
  async setEnabled(id: string, isEnabled: boolean): Promise<void> {
    await this.exclusive(async () => {
      const result = await this.options.manager.setBundleEnabled(id, isEnabled)
      if (isEnabled) await this.settle(id, result)
      else assertDone(result)
    })
  }

  /**
   * Start a plugin again with its files as they are now. One the user turned off stays off; one that was stopped because it
   * failed gets another try.
   * @param id - its package name.
   */
  async restart(id: string): Promise<void> {
    const { manager, records } = this.options
    await this.exclusive(async () => {
      const plugin = (await this.read()).find(installed => installed.id === id)
      const wasStopped = records.of(id)?.problem !== undefined
      if (plugin === undefined || !plugin.isEnabled && !wasStopped) return
      if (plugin.isEnabled) assertDone(await manager.setBundleEnabled(id, false))
      await this.settle(id, await manager.setBundleEnabled(id, true))
    })
  }

  /**
   * Turn a plugin off for a reason that is kept until it is resolved.
   * @param id - its package name.
   * @param problem - the reason.
   */
  async stop(id: string, problem: NonNullable<Installation['problem']>): Promise<void> {
    await this.exclusive(() => this.turnOff(id, problem))
  }

  /**
   * Look at every plugin after the application started: one that does not work with it, or failed to start, is turned off,
   * and one that works with it again is turned on.
   */
  async review(): Promise<void> {
    await this.exclusive(async () => {
      for (const { id, manifest, isEnabled, isIncompatible, failure } of await this.read()) {
        const before = this.options.records.of(id)
        if (before?.problem?.kind === 'restart') await this.record(id, undefined)
        const fits = manifest !== undefined && fitsThisApi(manifest.openatelier.api) && !isIncompatible
        if (manifest !== undefined && !fits) {
          if (isEnabled) await this.turnOff(id, { kind: 'incompatible' })
        } else if (isEnabled && failure !== undefined) {
          await this.turnOff(id, { kind: 'broken', message: failure })
        } else if (fits && before?.problem?.kind === 'incompatible') {
          await this.settle(id, await this.options.manager.setBundleEnabled(id, true))
        }
      }
    })
  }

  private read(): Promise<readonly InstalledFiles[]> {
    const { profile, manager, records } = this.options
    return readInstalled(profile, manager, id => records.of(id) !== undefined)
  }

  private async put(taken: CheckedPackage, steps: JobSteps, approvesScripts: boolean): Promise<void> {
    const { manager, records, now } = this.options
    const { name: id } = taken.manifest
    const present = (await this.read()).find(plugin => plugin.id === id)
    const before = records.of(id)
    // One that was stopped for a problem comes back with the version that may have solved it.
    const isEnabled = present === undefined || present.isEnabled || before?.problem !== undefined
    if (steps.signal.aborted) throw new StepCancelled()
    steps.enter('installing')
    if (present !== undefined) assertDone(await manager.removeBundle(id))
    const next: Installation = {
      origin: taken.origin, spec: taken.spec, installedAt: before?.installedAt ?? now(),
      ...taken.list === undefined ? {} : { list: taken.list },
    }
    try {
      const result = await this.add(taken, isEnabled, steps, approvesScripts)
      const isThere = (await this.read()).some(plugin => plugin.id === id)
      if (!isThere) assertDone(result)
      await records.set(id, next)
      await this.settle(id, result)
    } catch (error) {
      if (present !== undefined && before !== undefined) await this.putBack(id, before, isEnabled)
      else await records.set(id, undefined)
      throw error
    }
    const isBroken = records.of(id)?.problem?.kind === 'broken'
    if (isBroken && present !== undefined && before !== undefined && before.spec !== next.spec) {
      const message = this.brokenMessage(id)
      await this.putBack(id, before, isEnabled)
      throw new StepFailure('broken', message)
    }
    if (before?.spec !== next.spec) await this.discard(before)
  }

  private brokenMessage(id: string): string {
    const problem = this.options.records.of(id)?.problem
    return problem?.kind === 'broken' ? problem.message : ''
  }

  private async add(
    { manifest: { name, version }, spec }: CheckedPackage, enabled: boolean, steps: JobSteps, approvesScripts: boolean,
  ): Promise<ChangeResult> {
    const { manager } = this.options
    const requestId = brandString<PluginInstallRequestId>(randomUUID())
    const cancel = (): void => { void manager.cancelInstall(requestId) }
    const options = { enabled, requestId, expected: { name, version } }
    this.running = { requestId, steps }
    steps.signal.addEventListener('abort', cancel, { once: true })
    try {
      const result = await manager.installBundle(spec, options)
      const own = (result.pendingBuilds ?? []).filter(key => key === name || key.startsWith(`${name}@`))
      const isHeldForScripts = result.application === 'failed' && own.length > 0
      // Only the commands the user was shown are allowed; those of packages it depends on stay refused.
      return isHeldForScripts && approvesScripts ? await manager.installBundle(spec, { ...options, approvedBuilds: own }) : result
    } finally {
      steps.signal.removeEventListener('abort', cancel)
      this.running = undefined
    }
  }

  private async putBack(id: string, before: Installation, enabled: boolean): Promise<void> {
    const { manager, records, log } = this.options
    try {
      const isThere = (await this.read()).some(plugin => plugin.id === id)
      if (isThere) assertDone(await manager.removeBundle(id))
      assertDone(await manager.installBundle(before.spec, { enabled }))
      await records.set(id, before)
    } catch (error) {
      log(`The version of ${id} from before could not be put back`, error)
      await records.set(id, undefined)
    }
  }

  /** Record how a plugin that was turned on is doing. */
  private async settle(id: string, result: ChangeResult): Promise<void> {
    const plugin = (await this.read()).find(installed => installed.id === id)
    if (result.application === 'restart-required') {
      await this.record(id, { kind: 'restart' })
      return
    }
    const failure = plugin?.failure ?? (result.application === 'failed' ? result.error?.diagnostic ?? result.error?.code : undefined)
    if (failure === undefined) await this.record(id, undefined)
    else await this.turnOff(id, { kind: 'broken', message: failure })
  }

  private async turnOff(id: string, problem: NonNullable<Installation['problem']>): Promise<void> {
    const { manager, log } = this.options
    const result = await manager.setBundleEnabled(id, false)
    if (result.application === 'failed') log(`${id} could not be turned off`, result.error)
    await this.record(id, problem)
  }

  private async record(id: string, problem: Installation['problem']): Promise<void> {
    const { records, now } = this.options
    const { problem: _before, ...rest } = records.of(id) ?? { origin: 'personal' as const, spec: '', installedAt: now() }
    await records.set(id, { ...rest, ...problem === undefined ? {} : { problem } })
  }

  /** Delete the file kept of a package; a folder it was used from is the user's. */
  private async discard(before: Installation | undefined): Promise<void> {
    const isKeptFile = before !== undefined && dirname(before.spec) === this.options.packages && PACKAGE_FILE.test(basename(before.spec))
    if (isKeptFile) await rm(before.spec, { force: true })
  }

  private exclusive<T>(change: () => Promise<T>): Promise<T> {
    const result = this.changes.then(change)
    this.changes = result.catch(() => undefined)
    return result
  }
}
