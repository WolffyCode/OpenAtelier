/**
 * Check the packages a desktop runtime ships against the notices license policy, which owns the permissive list and
 * the identity-scoped exceptions. Only packages this line brings in can fail the check; DSH's own baseline and every
 * package without a license file only go into the report.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, normalize } from 'node:path'
import { load } from 'js-yaml'
import { isAcceptedRuntimeLicense } from '../../scripts/gen-third-party-notices.ts'

/** The packages this line ships. Their production closure in the source lock is what the check may fail on. */
const lineImporters = new Set(['agent-claude', 'agent-codex', 'agent-contracts', 'agent-directory', 'agent-directory-builtin', 'agent-directory-paseo',
  'identity', 'paseo-runtime'].map(name => 'packages/oa/' + name))
const productionGroups = ['dependencies', 'optionalDependencies'] as const
const licenseFile = /^(?:licen[cs]e|copying|notice)(?:[.-].*)?$/iu

interface SourceLock {
  importers: Record<string, Partial<Record<string, Record<string, { version: string }>>>>
  snapshots: Record<string, Partial<Record<string, Record<string, string>>>>
}

/**
 * @param lockText The source workspace's pnpm-lock.yaml.
 * @returns Names of every package the line's importers reach in production, through links among themselves and the
 *   lock's snapshots; DSH workspace packages they link to are DSH's baseline and are not followed.
 */
export function lineClosure(lockText: string): Set<string> {
  const lock = load(lockText) as SourceLock
  const names = new Set<string>()
  const visited = new Set<string>()
  function visitSnapshot(key: string): void {
    if (visited.has(key)) return
    visited.add(key)
    const snapshot = lock.snapshots[key]
    for (const group of productionGroups) {
      for (const [name, reference] of Object.entries(snapshot?.[group] ?? {})) {
        names.add(name)
        visitSnapshot(Object.hasOwn(lock.snapshots, reference) ? reference : name + '@' + reference)
      }
    }
  }
  function visitImporter(path: string): void {
    if (visited.has(path) || !lineImporters.has(path)) return
    visited.add(path)
    for (const group of productionGroups) {
      for (const [name, { version }] of Object.entries(lock.importers[path]?.[group] ?? {})) {
        if (version.startsWith('link:')) {
          visitImporter(normalize(join(path, version.slice('link:'.length))))
          continue
        }
        names.add(name)
        visitSnapshot(name + '@' + version)
      }
    }
  }
  for (const path of lineImporters) visitImporter(path)
  return names
}

function declaredLicense(manifest: Record<string, unknown>): string {
  if (typeof manifest['license'] === 'string') return manifest['license']
  const legacy = manifest['licenses']
  if (!Array.isArray(legacy)) return ''
  const types = legacy.map(entry => (entry as { type?: unknown }).type).filter((type): type is string => typeof type === 'string')
  return types.length > 1 ? '(' + types.join(' OR ') + ')' : types[0] ?? ''
}

/** @returns Every package directory below a node_modules directory, scoped and nested ones included. */
function packageDirectories(modules: string): string[] {
  const directories: string[] = []
  for (const entry of readdirSync(modules, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue
    const path = join(modules, entry.name)
    const children = entry.name.startsWith('@') ? readdirSync(path).map(name => join(path, name)) : [path]
    for (const child of children) {
      if (!existsSync(join(child, 'package.json'))) continue
      directories.push(child)
      if (existsSync(join(child, 'node_modules'))) directories.push(...packageDirectories(join(child, 'node_modules')))
    }
  }
  return directories
}

/**
 * @param modules The runtime's node_modules directory.
 * @param closure What {@link lineClosure} returned.
 * @returns The packages of this line the policy refuses, and a report of everything else worth a later look.
 */
export function checkRuntimeLicenses(modules: string, closure: ReadonlySet<string>) {
  const failures: string[] = []
  const report = { refusedBaseline: [] as string[], withoutLicenseFile: { line: [] as string[], baseline: [] as string[] } }
  let packages = 0
  for (const directory of packageDirectories(modules)) {
    packages++
    const manifest = JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8')) as Record<string, unknown>
    const name = String(manifest['name'])
    const license = declaredLicense(manifest)
    const id = `${name}@${String(manifest['version'])}`
    const isLine = closure.has(name)
    if (!isAcceptedRuntimeLicense(name, license)) (isLine ? failures : report.refusedBaseline).push(`${id} (${license || 'none'})`)
    if (!readdirSync(directory).some(file => licenseFile.test(file))) report.withoutLicenseFile[isLine ? 'line' : 'baseline'].push(id)
  }
  return { packages, lineNames: closure.size, failures, report }
}

if (import.meta.main) {
  const [modules, reportPath] = process.argv.slice(2)
  if (!modules || !reportPath) throw new Error('Usage: node check-runtime-licenses.ts <runtime node_modules> <report.json>')
  const result = checkRuntimeLicenses(modules, lineClosure(readFileSync('pnpm-lock.yaml', 'utf8')))
  writeFileSync(reportPath, JSON.stringify(result, null, 1) + '\n')
  console.log(JSON.stringify({ packages: result.packages, lineNames: result.lineNames, failures: result.failures,
    refusedBaseline: result.report.refusedBaseline.length, withoutLicenseFile: {
      line: result.report.withoutLicenseFile.line.length, baseline: result.report.withoutLicenseFile.baseline.length } }))
  if (result.failures.length > 0) process.exitCode = 1
}
