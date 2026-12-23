import { expect, it } from 'vitest'
import { readBench, hyperfine, benchmarkFile } from '../src/client/cards/bench/model.ts'
import { commandRun } from '../src/client/model/turn-commands.ts'

it('uses the median, the spread and direction, presenting regressions first', () => {
  const data = readBench(JSON.stringify([
    { name: 'latency', before: [10,12,11], after: [4,5,6], unit: 'ms' },
    { name: 'fps', before: 60, after: 30, unit: 'fps', better: 'higher' },
    { name: 'noise', before: [100,110], after: [102,108], unit: 's' },
    { name: 'bad', after: 1, unit: 's' },
  ]), false)
  expect(data?.map(m => [m.name, m.worse, m.flat])).toEqual([['fps',true,false],['latency',false,false],['noise',false,true]])
  expect(data?.[1]?.change).toBe('2.2×')
  const output = '{"results":[{"command":"a","times":[1,2,3]},{"command":"b","times":[4,5,6]}]}'
  expect(hyperfine(commandRun('1','hyperfine a b',output)!)?.[0]?.change).toBe('2.5×')
  expect(benchmarkFile(commandRun('3','cd app && hyperfine --export-json report.json a b','')!)).toBe('app/report.json')
  expect(hyperfine(commandRun('2','echo',output)!)).toBeUndefined()
})
