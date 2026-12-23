import { expect, it } from 'vitest'
import { testInvocation } from '../src/recorded-tests.ts'

it('retains a simple literal test with its recorded directory only', () => {
  expect(testInvocation('cd packages/app && pnpm exec vitest run tree')).toEqual({
    directory:'packages/app', program:'pnpm', args:['exec','vitest','run','tree'],
  })
  for (const line of ['git commit && pnpm test','pnpm test ; echo ok','jest | cat','npx jest','vitest $(echo x)','pnpm test --config x']) {
    expect(testInvocation(line)).toBeUndefined()
  }
})
