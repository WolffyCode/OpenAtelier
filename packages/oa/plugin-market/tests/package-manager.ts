/** The harness's package manager as far as the market uses it, over a real profile folder and without pnpm. */
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { BundleInfo, ChangeResult, InstallBundleOptions, PluginInfo, PluginInstallRequestId } from '@deepseek-ai/dsh-plugin-manager/types'
import { x as extractArchive } from 'tar'
import type { PackageManager } from '../src/host/installer.ts'

/** A plugin whose Host half holds this fails when it starts. */
export const BROKEN = 'throw new Error("it is broken")'

/** The package manager, and what it was asked. */
export class FakePackageManager implements PackageManager {
  readonly asked: string[] = []
  /** What the next installation answers in place of installing. */
  nextResult: Partial<ChangeResult> | undefined
  /** Held installations wait for this. */
  gate: Promise<unknown> = Promise.resolve()
  private readonly enabled = new Map<string, boolean>()
  private readonly cancelled = new Set<string>()

  constructor(private readonly profile: string) {
    mkdirSync(join(profile, 'node_modules'), { recursive: true })
    this.write({})
  }

  listBundles({ names }: { readonly names: readonly string[] }): Promise<readonly BundleInfo[]> {
    return Promise.resolve(names.map(name => ({
      name, official: false, availability: 'profile', enabled: this.enabled.get(name) === true, installed: true, optional: false, removable: true,
      rows: [{ entryId: name } as never], overrides: [],
    })))
  }

  listPlugins(): Promise<readonly PluginInfo[]> {
    return Promise.resolve(Object.keys(this.read()).filter(name => this.enabled.get(name) === true).map(name => (
      { entryId: name, fiberPhase: this.isBroken(name) ? 'failed' : 'active', diagnostic: 'it is broken' } as never
    )))
  }

  async installBundle(spec: string, options: InstallBundleOptions): Promise<ChangeResult> {
    const name = options.expected?.name ?? this.nameIn(spec)
    this.asked.push(`install ${name}${options.approvedBuilds === undefined ? '' : ' with scripts'}`)
    await this.gate
    const { nextResult } = this
    this.nextResult = undefined
    if (nextResult !== undefined) return { ...this.done('install', name), ...nextResult }
    if (options.requestId !== undefined && this.cancelled.has(options.requestId)) return { ...this.done('install', name), application: 'cancelled' }
    const folder = join(this.profile, 'node_modules', name)
    if (statSync(spec).isDirectory()) symlinkSync(spec, folder)
    else {
      mkdirSync(folder, { recursive: true })
      extractArchive({ file: spec, cwd: folder, strip: 1, sync: true })
    }
    this.write({ ...this.read(), [name]: spec })
    this.enabled.set(name, options.enabled ?? true)
    return this.done('install', name)
  }

  cancelInstall(requestId: PluginInstallRequestId): ReturnType<PackageManager['cancelInstall']> {
    this.cancelled.add(requestId)
    return Promise.resolve({ status: 'cancelled' })
  }

  removeBundle(name: string): Promise<ChangeResult> {
    this.asked.push(`remove ${name}`)
    const { [name]: _removed, ...others } = this.read()
    this.write(others)
    rmSync(join(this.profile, 'node_modules', name), { recursive: true, force: true })
    return Promise.resolve(this.done('remove', name))
  }

  setBundleEnabled(name: string, enabled: boolean): Promise<ChangeResult> {
    this.asked.push(`${enabled ? 'enable' : 'disable'} ${name}`)
    this.enabled.set(name, enabled)
    return Promise.resolve(this.done('enable', name))
  }

  /** Spoil an installed plugin, as a change of the application would. @param name - which. */
  spoil(name: string): void {
    writeFileSync(join(this.profile, 'node_modules', name, 'index.js'), BROKEN)
  }

  private isBroken(name: string): boolean {
    const file = join(this.profile, 'node_modules', name, 'index.js')
    return existsSync(file) && readFileSync(file, 'utf8') === BROKEN
  }

  private nameIn(spec: string): string {
    return Object.keys(this.read()).find(name => spec.includes(name)) ?? 'notes'
  }

  private done(stage: ChangeResult['stage'], target: string): ChangeResult {
    return { changed: true, application: 'applied', stage, target }
  }

  private read(): Record<string, string> {
    return (JSON.parse(readFileSync(join(this.profile, 'package.json'), 'utf8')) as { dependencies: Record<string, string> }).dependencies
  }

  private write(dependencies: Record<string, string>): void {
    writeFileSync(join(this.profile, 'package.json'), JSON.stringify({ dependencies }))
  }
}
