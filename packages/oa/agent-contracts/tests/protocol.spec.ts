import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import ts from 'typescript'
import manifest from '../package.json' with { type: 'json' }
import { expect, it } from 'vitest'
import * as root from '@openatelier/agent-contracts'
import * as ids from '@openatelier/agent-contracts/ids'
import * as protocol from '@openatelier/agent-contracts/public'
import * as host from '@openatelier/agent-contracts/host'

const compilerTimeoutMs = 30_000
const packageRoot = resolve(import.meta.dirname, '..')

it('exports no runtime values to either compiler target', () => {
  for (const entry of [root, ids, protocol, host]) {
    expect(Object.keys(entry)).toEqual([])
  }
})

it('keeps engine ids, provider registration and raw ACP fields out of public calls', { timeout: compilerTimeoutMs }, () => {
  const consumer = resolve(packageRoot, 'tests/consumer.ts')
  const config = ts.parseJsonConfigFileContent({
    extends: '../../../tsconfig.base.json',
    files: [consumer],
    compilerOptions: { noEmit: true, composite: false, incremental: false },
  }, ts.sys, packageRoot)
  expect(config.errors).toEqual([])
  const program = ts.createProgram(config.fileNames, config.options)
  const file = program.getSourceFile(consumer)
  if (!file) throw new Error('Missing consumer fixture')
  const diagnostics = [...program.getSyntacticDiagnostics(file), ...program.getSemanticDiagnostics(file)]
  const failures = diagnostics.map(issue => ts.flattenDiagnosticMessageText(issue.messageText, '\n'))
  expect(failures, failures.join('\n')).toEqual([])
})

it.each(['public', 'extensions', 'host', 'ids'])('preserves the %s declaration snapshot', (entry) => {
  const fileName = `${entry}.ts`
  const source = readFileSync(resolve(packageRoot, 'src', fileName), 'utf8')
  const declaration = ts.transpileDeclaration(source, {
    fileName, compilerOptions: { removeComments: true },
  })
  expect(declaration.diagnostics).toEqual([])
  if (entry === 'public' || entry === 'extensions') {
    expect(declaration.outputText).not.toMatch(/NativeRef|ProviderKey|Lease|@getpaseo|_meta|ProviderRegistry/)
  }
  expect(declaration.outputText).toMatchSnapshot()
})

it('uses the installed ACP version reviewed for this projection', () => {
  const installed: unknown = JSON.parse(readFileSync(resolve(packageRoot, 'node_modules/@agentclientprotocol/sdk/package.json'), 'utf8'))
  if (!installed || typeof installed !== 'object' || !('version' in installed)) throw new Error('Missing ACP SDK version')
  expect(installed.version).toBe(manifest.devDependencies['@agentclientprotocol/sdk'])
  expect({ projection: '0.3.0', acp: 'v1 schema-v1.38.0 (2326d480)', sdk: installed.version }).toMatchSnapshot()
})
