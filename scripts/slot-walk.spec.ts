/**
 * The slot scan reads SlotMap merges under both module names of the ui-slots
 * declarations; reference collection counts a name only where a seed mentions
 * it outside comments.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { collectSlotEntries } from './gen-client-catalog.ts'
import { indexExportedTypes, referencedTypeNames, scanSlotFiles, slotDeclarations } from './slot-walk.ts'
import type { TypeDeclaration } from './slot-walk.ts'

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

it.each([
  ['package root', '@deepseek-ai/dsh-client-ui-slots'],
  ['/client subpath', '@deepseek-ai/dsh-client-ui-slots/client'],
])('reads a SlotMap merge declared under the %s', (_label, moduleName) => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-slot-walk-'))
  roots.push(root)
  const files: Record<string, string> = {
    'packages/client/owner/package.json': JSON.stringify({ name: '@fixture/owner' }),
    'packages/client/owner/src/client/slots.ts': [
      `declare module '${moduleName}' {`,
      '  interface SlotMap {',
      '    /** Fixture slot. */',
      "    'fixture.slot': { kind: 'single'; scope: 'root' }",
      '  }',
      '}',
      'export {}',
      '',
    ].join('\n'),
  }
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }

  const scanned = scanSlotFiles(root, ['packages/*/*/src/**/*.ts'])
  expect(scanned.map(file => file.rel)).toEqual(['packages/client/owner/src/client/slots.ts'])
  expect(scanned.flatMap(file => slotDeclarations(file)).map(declaration => [declaration.key, declaration.kind, declaration.scope]))
    .toEqual([['fixture.slot', 'single', 'root']])
})

/** Type index for reference collection; matching reads only the indexed names. */
const TYPES = new Map<string, TypeDeclaration>(['Command', 'Session', 'Workspace'].map(name => [name, {
  name,
  text: `export interface ${name} {}`,
  source: 'packages/client/owner/src/client/types.ts:1',
}]))

it('does not count a name that only a JSDoc or line comment of the seed mentions', () => {
  const seed = [
    '/** Row shown for one Session. */',
    'export interface RowProps {',
    '  // Workspace picker state',
    '  open: boolean',
    '}',
  ].join('\n')
  expect(referencedTypeNames([seed], TYPES)).toEqual([])
})

it('counts a name in a type position', () => {
  const seed = [
    '/** Row shown for one Session in a Workspace. */',
    'export interface RowProps {',
    '  run: (command: Command) => void',
    '  workspace?: Workspace',
    '}',
  ].join('\n')
  expect(referencedTypeNames([seed], TYPES)).toEqual(['Command', 'Workspace'])
})

it.each([
  ['string', "'https://example.test/'"],
  ['template', '`https://${string}/`'],
])('does not take // inside a %s literal type for a comment', (_label, literal) => {
  const seed = [
    'export interface LinkProps {',
    `  href: ${literal} | Workspace // opens the Session`,
    '}',
  ].join('\n')
  expect(referencedTypeNames([seed], TYPES)).toEqual(['Workspace'])
})

it('binds shared MessageId references to the importing slot owner through re-exports', () => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-slot-walk-'))
  roots.push(root)
  const patterns = ['packages/*/*/src/**/*.ts']
  for (const name of ['First', 'Second']) {
    const dir = join(root, 'packages/client', name)
    mkdirSync(join(dir, 'src'), { recursive: true })
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: `@fixture/${name}` }))
    writeFileSync(join(dir, 'src/brand.ts'), [
      `export type MessageId = { readonly brand: '${name}' }`,
      'export declare function MessageId(value: string): MessageId',
    ].join('\n'))
    writeFileSync(join(dir, 'src/types.ts'), "export type { MessageId } from './brand.ts'")
    writeFileSync(join(dir, 'src/slots.ts'), [
      "import type { MessageId as Mid } from './types.ts'",
      `export interface ${name}Props { id: Mid }`,
      `export type ${name}Shadow<MessageId> = { value: MessageId }`,
      "declare module '@deepseek-ai/dsh-client-ui-slots' {",
      '  interface SlotMap {',
      '    /** Fixture action. */',
      `    'fixture.${name}': { kind: 'single'; scope: 'root'; owner: ${name}Props }`,
      '  }',
      '}',
    ].join('\n'))
  }

  const third = join(root, 'packages/client/Third')
  mkdirSync(join(third, 'src'), { recursive: true })
  writeFileSync(join(third, 'package.json'), JSON.stringify({ name: '@fixture/Third' }))
  writeFileSync(join(third, 'src/slots.ts'), [
    "import type { MessageId } from '../../First/src/types.ts'",
    "import type { MessageId as OtherId } from '../../Second/src/types.ts'",
    'export interface BothProps { id: MessageId; second: OtherId }',
  ].join('\n'))
  writeFileSync(join(third, 'unindexed.ts'), 'export type MessageId = number')
  writeFileSync(join(third, 'src/external.ts'), [
    "import type { MessageId } from '../unindexed.ts'",
    'export interface ExternalProps { id: MessageId }',
  ].join('\n'))
  const types = indexExportedTypes(root, patterns)
  expect(types.get('ExternalProps')?.referencedSources?.().size).toBe(0)
  expect(types.get('BothProps')?.referencedSources?.().size).toBe(0)
  const entries = collectSlotEntries(root)
  for (const name of ['First', 'Second']) {
    expect(types.get(`${name}Props`)?.referencedSources?.().get('MessageId'))
      .toBe(`packages/client/${name}/src/brand.ts:1`)
    expect(types.get(`${name}Shadow`)?.referencedSources?.().size).toBe(0)
    expect(entries.find(entry => entry.key === `fixture.${name}`)?.ownerPropsReferences).toEqual(['MessageId'])
  }
})
