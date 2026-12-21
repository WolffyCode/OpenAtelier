/** Which files are listed under others of their folder. */
import { expect, it } from 'vitest'
import { DEFAULT_NESTING, nestBy } from '../src/client/nesting.ts'

const under = (names: readonly string[], rules = DEFAULT_NESTING): Record<string, string> => Object.fromEntries(nestBy(rules)(names))

it('puts what goes with a file under it, by the name they share', () => {
  expect(under(['a.ts', 'a.test.ts', 'a.d.ts', 'b.test.ts', 'a.module.css', 'c.tsx', 'c.spec.tsx'])).toEqual({
    'a.test.ts': 'a.ts', 'a.d.ts': 'a.ts', 'a.module.css': 'a.ts', 'c.spec.tsx': 'c.tsx',
  })
})

it('puts every file a pattern fits under one that is named whole', () => {
  expect(under(['tsconfig.json', 'tsconfig.base.json', 'tsconfig..json', 'package.json', 'pnpm-lock.yaml', '.env', '.env.local'])).toEqual({
    'tsconfig.base.json': 'tsconfig.json', 'pnpm-lock.yaml': 'package.json', '.env.local': '.env',
  })
  expect(under(['tsconfig.base.json', 'pnpm-lock.yaml'])).toEqual({})
})

it('puts a file under one other at most, and none under that', () => {
  const rules = [{ file: 'a', under: ['b'] }, { file: 'b', under: ['c'] }, { file: 'd', under: ['b', 'a', 'd'] }]
  expect(under(['a', 'b', 'c', 'd'], rules)).toEqual({ b: 'a' })
})

it('takes names as they are, whatever they mean elsewhere', () => {
  expect(under(['$&.ts', '$&.test.ts', 'constructor'])).toEqual({ '$&.test.ts': '$&.ts' })
})
