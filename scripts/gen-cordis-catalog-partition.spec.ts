/**
 * Acceptance-path coverage for the cordis-surface partition backstops
 * (`walkPartitionProblems` + the AST scan helpers): a declared Context key or
 * Events member the rendering projection cannot see must carry a named walk
 * exemption, an exemption must stay live in both directions, and the scan
 * itself must reach nested (`src/**`) and Events-only merge files.
 */

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import ts from 'typescript'
import { contextKeyMap, contextMergeFiles, eventNameList } from './cordis-walk.ts'
import { SERVICE_PAGE, SERVICE_WALK_EXEMPTIONS, TYPE_LINK_EXEMPTIONS, walkPartitionProblems } from './gen-cordis-catalog.ts'
import type { WalkPartitionInput, WalkPartitionMaps } from './gen-cordis-catalog.ts'

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

/** A consistent baseline the red cases mutate one facet at a time. */
function baseline(): { input: WalkPartitionInput; maps: WalkPartitionMaps } {
  return {
    input: {
      renderedKeys: new Map([['llm', 'packages/llm/llm/src/index.ts:10']]),
      renderedScopes: new Set(['llm']),
      renderedEventNames: new Set(['llm/request']),
      declaredKeys: new Map([
        ['llm', 'packages/llm/llm/src/index.ts'],
        ['theme', 'packages/client/ui-theme/src/client/index.ts'],
      ]),
      declaredEvents: new Map([
        ['llm/request', 'packages/llm/llm/src/index.ts'],
        ['theme/change', 'packages/client/ui-theme/src/client/index.ts'],
      ]),
    },
    maps: {
      servicePage: { llm: 'llm-streaming.md' },
      serviceWalkExemptions: { theme: 'client-side — packages/client/ui-theme/README.md owns the surface' },
      eventScopePage: { llm: 'llm-streaming.md' },
      eventWalkExemptions: { 'theme/change': 'client-face — packages/client/ui-theme/README.md owns the surface' },
    },
  }
}

describe('walkPartitionProblems', () => {
  it.each([
    ['oaHostSource', 'index'], ['oaAgentDirectory', 'index'], ['oaProviderRegistry', 'index'],
    ['oaEmbeddedClaim', 'index'], ['oaAgentCatalog', 'remote'], ['oaSessionIndex', 'remote'],
    ['oaConversation', 'remote'], ['oaAgentExtensions', 'remote'], ['oaAgentRoles', 'remote'], ['oaRoleLibrary', 'index'], ['oaSessionResources', 'index'],
  ])('requires a documented owner for the private service ctx.%s', (key, file) => {
    const { input, maps } = baseline()
    const source = `packages/oa/agent-directory/src/${file}.ts`
    const readme = 'packages/oa/agent-directory/README.md'
    const reason = SERVICE_WALK_EXEMPTIONS[key]!
    expect(reason).toContain(readme)
    expect(readFileSync(join(import.meta.dirname, '..', readme), 'utf8')).toContain('`ctx.' + key + '`')
    const declaredKeys = new Map(input.declaredKeys).set(key, source)
    const serviceWalkExemptions = { ...maps.serviceWalkExemptions, [key]: reason }
    expect(walkPartitionProblems({ ...input, declaredKeys }, { ...maps, serviceWalkExemptions })).toEqual([])
    expect(walkPartitionProblems({ ...input, declaredKeys }, maps)).toEqual([
      expect.stringContaining(`ctx.${key} (${source}) is declared in a Context merge but invisible`),
    ])
  })

  it.each([
    ['canvas', 'canvas'], ['chatComponent', 'component-chat'], ['hosts', 'hosts'],
  ] as const)('requires the browser service ctx.%s to name its documentation owner', (key, pkg) => {
    const { input, maps } = baseline()
    const source = `packages/oa/${pkg}/src/contract.ts`
    const readme = `packages/oa/${pkg}/README.md`
    const reason = SERVICE_WALK_EXEMPTIONS[key]!
    expect(reason).toContain(readme)
    expect(readFileSync(join(import.meta.dirname, '..', readme), 'utf8')).toContain('`ctx.' + key + '`')
    const declaredKeys = new Map(input.declaredKeys).set(key, source)
    const serviceWalkExemptions = { ...maps.serviceWalkExemptions, [key]: reason }
    expect(walkPartitionProblems({ ...input, declaredKeys }, { ...maps, serviceWalkExemptions })).toEqual([])
    expect(walkPartitionProblems({ ...input, declaredKeys }, maps)).toEqual([
      expect.stringContaining(`ctx.${key} (${source}) is declared in a Context merge but invisible`),
    ])
  })

  it('accepts a partition where every declared key and event is rendered or exempted', () => {
    const { input, maps } = baseline()
    expect(walkPartitionProblems(input, maps)).toEqual([])
  })

  it('requires the rendered local Host identity on the connection and device page', () => {
    const { input, maps } = baseline()
    const key = 'localHostIdentity'
    const source = 'packages/oa/hosts/src/index.ts'
    const declaredKeys = new Map(input.declaredKeys).set(key, source)
    const renderedKeys = new Map(input.renderedKeys).set(key, source)
    const surface = { ...input, declaredKeys, renderedKeys }
    expect(SERVICE_PAGE[key]).toBe('web-server.md')
    const servicePage = { ...maps.servicePage, [key]: SERVICE_PAGE[key]! }
    expect(walkPartitionProblems(surface, { ...maps, servicePage })).toEqual([])
    expect(walkPartitionProblems(surface, maps)).toEqual([
      expect.stringContaining('service ctx.localHostIdentity (packages/oa/hosts/src/index.ts) has no SERVICE_PAGE entry'),
    ])
  })

  it('requires browser settings navigation to name its package documentation', () => {
    const { input, maps } = baseline()
    const key = 'settingsPanel'
    const readme = 'packages/oa/settings/README.md'
    const reason = SERVICE_WALK_EXEMPTIONS[key]!
    expect(reason).toContain(readme)
    expect(readFileSync(join(import.meta.dirname, '..', readme), 'utf8')).toContain('`ctx.settingsPanel`')
    const declaredKeys = new Map(input.declaredKeys).set(key, 'packages/oa/settings/src/client/index.ts')
    const serviceWalkExemptions = { ...maps.serviceWalkExemptions, [key]: reason }
    expect(walkPartitionProblems({ ...input, declaredKeys }, { ...maps, serviceWalkExemptions })).toEqual([])
    expect(walkPartitionProblems({ ...input, declaredKeys }, maps)).toEqual([
      expect.stringContaining('ctx.settingsPanel (packages/oa/settings/src/client/index.ts) is declared in a Context merge but invisible'),
    ])
  })

  it('rejects a declared event that is neither rendered nor exempted, naming its file', () => {
    const { input, maps } = baseline()
    const problems = walkPartitionProblems(input, { ...maps, eventWalkExemptions: {} })
    expect(problems).toEqual([
      expect.stringContaining("event 'theme/change' (packages/client/ui-theme/src/client/index.ts) is declared in an Events merge but invisible"),
    ])
  })

  it('rejects an event exemption whose event the projection renders', () => {
    const { input, maps } = baseline()
    // A projection that renders theme/change necessarily renders the theme
    // scope too; the fixture models that and maps the scope so the only
    // violation is the stale exemption.
    const rendered = {
      ...input,
      renderedScopes: new Set(['llm', 'theme']),
      renderedEventNames: new Set(['llm/request', 'theme/change']),
    }
    const mapped = { ...maps, eventScopePage: { llm: 'llm-streaming.md', theme: 'client-modules.md' } }
    expect(walkPartitionProblems(rendered, mapped)).toEqual([
      expect.stringContaining("event 'theme/change' is rendered by the projection but still listed in EVENT_WALK_EXEMPTIONS"),
    ])
  })

  it('rejects rendered surface the independent scan cannot see, naming the scan as the defect', () => {
    const { input, maps } = baseline()
    const blind = {
      ...input,
      declaredKeys: new Map([['theme', 'packages/client/ui-theme/src/client/index.ts']]),
      declaredEvents: new Map([['theme/change', 'packages/client/ui-theme/src/client/index.ts']]),
    }
    expect(walkPartitionProblems(blind, maps)).toEqual([
      expect.stringContaining('ctx.llm is rendered by the projection but the independent scan finds no Context merge declaring it'),
      expect.stringContaining("event 'llm/request' is rendered by the projection but the independent scan finds no Events merge declaring it"),
    ])
  })

  it('rejects an event exemption no Events merge declares', () => {
    const { input, maps } = baseline()
    const stale = { ...maps, eventWalkExemptions: { ...maps.eventWalkExemptions, 'gone/away': 'nothing owns this' } }
    expect(walkPartitionProblems(input, stale)).toEqual([
      expect.stringContaining("EVENT_WALK_EXEMPTIONS names 'gone/away' but no Events merge declares it"),
    ])
  })

  it('rejects a declared Context key that is neither rendered nor exempted', () => {
    const { input, maps } = baseline()
    const problems = walkPartitionProblems(input, { ...maps, serviceWalkExemptions: {} })
    expect(problems).toEqual([
      expect.stringContaining('ctx.theme (packages/client/ui-theme/src/client/index.ts) is declared in a Context merge but invisible'),
    ])
  })

  it('rejects an unmapped rendered service with its source pointer, and stale page maps both ways', () => {
    const { input, maps } = baseline()
    const problems = walkPartitionProblems(input, {
      ...maps,
      servicePage: { ghost: 'core.md' },
      eventScopePage: { specter: 'core.md' },
    })
    expect(problems).toEqual(expect.arrayContaining([
      expect.stringContaining('service ctx.llm (packages/llm/llm/src/index.ts:10) has no SERVICE_PAGE entry'),
      expect.stringContaining("event scope 'llm/*' has no EVENT_SCOPE_PAGE entry"),
      expect.stringContaining("SERVICE_PAGE maps 'ctx.ghost' but the projection discovers no such service"),
      expect.stringContaining("EVENT_SCOPE_PAGE maps 'specter/*' but the projection discovers no such scope"),
    ]))
    expect(problems).toHaveLength(4)
  })

  it('requires the canvas store on the storage page, with its record types owned by the canvas README', () => {
    const { input, maps } = baseline()
    const key = 'canvasStore'
    const source = 'packages/oa/canvas/src/index.ts'
    const surface = {
      ...input,
      declaredKeys: new Map(input.declaredKeys).set(key, source),
      renderedKeys: new Map(input.renderedKeys).set(key, source),
    }
    expect(SERVICE_PAGE[key]).toBe('storage.md')
    expect(walkPartitionProblems(surface, { ...maps, servicePage: { ...maps.servicePage, [key]: SERVICE_PAGE[key]! } })).toEqual([])
    expect(walkPartitionProblems(surface, maps)).toEqual([
      expect.stringContaining('service ctx.canvasStore (packages/oa/canvas/src/index.ts) has no SERVICE_PAGE entry'),
    ])
    const readme = 'packages/oa/canvas/README.md'
    const readmeText = readFileSync(join(import.meta.dirname, '..', readme), 'utf8')
    for (const type of ['CanvasChange', 'CanvasFollowFrame', 'CanvasId', 'CanvasRevision', 'WriteTicket']) {
      expect(TYPE_LINK_EXEMPTIONS[type]).toContain(readme)
      expect(readmeText).toContain(`\`${type}\``)
    }
  })
})

describe('cordis-walk scan reach', () => {
  it('finds Context keys and Events names in nested Events-only merge files', () => {
    const root = mkdtempSync(join(tmpdir(), 'cordis-walk-'))
    roots.push(root)
    const dir = join(root, 'packages/client/ui-x/src/client')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'index.ts'), [
      "declare module '@deepseek-ai/cordis' {",
      '  interface Events {',
      "    'x/changed'(): void",
      '  }',
      '}',
      'export {}',
      '',
    ].join('\n'))
    const merges = contextMergeFiles(root, 'packages/*/*/src/**/*.ts')
    expect(merges.map(m => m.rel)).toEqual(['packages/client/ui-x/src/client/index.ts'])
    const only = merges[0]
    if (!only) throw new Error('scan returned no merge')
    expect(eventNameList(only.body, only.sf)).toEqual(['x/changed'])
    expect([...contextKeyMap(only.body, only.sf).keys()]).toEqual([])
  })

  it('yields every merge block of a multi-block file, double-quoted heads, and .tsx sources', () => {
    const root = mkdtempSync(join(tmpdir(), 'cordis-walk-'))
    roots.push(root)
    const dir = join(root, 'packages/client/ui-x/src')
    mkdirSync(dir, { recursive: true })
    // The Typert analyzer reads every cordis module block in a file; the
    // backstop must not stop at the first one, skip the double-quoted legal
    // form, or ignore .tsx sources.
    writeFileSync(join(dir, 'split.ts'), [
      "declare module '@deepseek-ai/cordis' {",
      '  interface Context {',
      '    first: FirstService',
      '  }',
      '}',
      'declare module "@deepseek-ai/cordis" {',
      '  interface Events {',
      "    'second/changed'(): void",
      '  }',
      '}',
      'export {}',
      '',
    ].join('\n'))
    writeFileSync(join(dir, 'view.tsx'), [
      "declare module '@deepseek-ai/cordis' {",
      '  interface Context {',
      '    fromTsx: TsxService',
      '  }',
      '}',
      'export {}',
      '',
    ].join('\n'))
    const merges = contextMergeFiles(root, ['packages/*/*/src/**/*.ts', 'packages/*/*/src/**/*.tsx'])
    expect(merges.map(m => m.rel)).toEqual([
      'packages/client/ui-x/src/split.ts',
      'packages/client/ui-x/src/split.ts',
      'packages/client/ui-x/src/view.tsx',
    ])
    const keys = merges.flatMap(m => [...contextKeyMap(m.body, m.sf).keys()])
    const events = merges.flatMap(m => eventNameList(m.body, m.sf))
    expect(keys).toEqual(['first', 'fromTsx'])
    expect(events).toEqual(['second/changed'])
  })

  it('reads string-literal and identifier service and event names', () => {
    const sf = ts.createSourceFile('x.ts', [
      "declare module '@deepseek-ai/cordis' {",
      '  interface Events {',
      "    'scope/list'(items: string[]): void",
      '    plain(): void',
      '  }',
      '  interface Context {',
      '    thing: ThingService',
      "    'connection.authentication': AuthenticationService",
      '    "connection.other": OtherService',
      '  }',
      '}',
      '',
    ].join('\n'), ts.ScriptTarget.Latest, true)
    const body = sf.statements[0] && ts.isModuleDeclaration(sf.statements[0]) && sf.statements[0].body
      && ts.isModuleBlock(sf.statements[0].body)
      ? sf.statements[0].body
      : null
    if (!body) throw new Error('fixture did not parse to a module block')
    expect(eventNameList(body, sf)).toEqual(['scope/list', 'plain'])
    expect([...contextKeyMap(body, sf)]).toEqual([
      ['thing', 'ThingService'],
      ['connection.authentication', 'AuthenticationService'],
      ['connection.other', 'OtherService'],
    ])
  })
})
