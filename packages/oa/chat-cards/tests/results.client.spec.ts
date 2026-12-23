// @vitest-environment jsdom
import { expect, it } from 'vitest'
import { fromRun, report, review } from '../src/client/cards/results/read.ts'
import { commandRun } from '../src/client/model/turn-commands.ts'

it('requires a matching program and output and keeps file, failure and skip details', () => {
  const body = '{"testResults":[{"name":"x","assertionResults":[{"title":"a","status":"failed","failureMessages":["detail"]}]}]}'
  expect(fromRun('tests', commandRun('a','pnpm vitest run', body)!)?.rows[0]).toMatchObject({ path:'x', state:'failed', source:'detail' })
  expect(fromRun('tests', commandRun('a','echo fake', body)!)).toBeUndefined()
  expect(report('tests','<testsuite file="a"><testcase name="b"><skipped/></testcase></testsuite>')?.rows[0]?.state).toBe('skipped')
  expect(report('tests','Tests: 1 failed, 3 passed, 4 total')?.counts).toMatchObject({ failed:1, passed:3 })
  expect(report('tests','{"testResults":[{}]}')).toBeUndefined()
  const incomplete = { testResults:[{ name:'x', assertionResults:[{ title:'ok',status:'passed' },{ status:'failed' }] }] }
  expect(report('tests',JSON.stringify(incomplete))).toBeUndefined()
})

it('reads three diagnostic producers and defaults a review to advice', () => {
  expect(report('checks','a.ts(6,8): error TS2339: missing')?.rows[0]).toMatchObject({ path:'a.ts',line:6 })
  expect(report('checks','[{"filePath":"a","messages":[{"severity":2,"message":"x"}]}]')?.rows[0]?.state).toBe('failed')
  expect(report('checks','{"runs":[{"results":[{"message":{"text":"x"}}]}]}')?.rows[0]?.name).toBe('x')
  expect(review([{ title:'x' }])?.rows[0]?.state).toBe('warning')
  expect(review([{ detail:'x' }])).toBeUndefined()
})

it('folds repeating frames without changing the trace for copy', () => {
  const raw = 'RangeError: loop\n    at loop (a.ts:4:1)\n    at loop (a.ts:4:1)\n    at init (node:internal/test:4:2)'
  const trace = report('stack',raw)
  expect(trace?.raw).toBe(raw)
  expect(trace?.rows).toHaveLength(2)
  expect(trace?.rows[0]).toMatchObject({ name:'loop',path:'a.ts',line:4,time:2 })
  expect(trace?.rows[1]?.library).toBe(true)
})
