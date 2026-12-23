// Shell lines are taken apart only as far as they are plain; anything else is not repeated and not guessed.
import { expect, it } from 'vitest'
import { plainOutput, readCommandLine } from '../src/client/model/command-line.ts'
import { commandRun } from '../src/client/model/turn-commands.ts'
import { fieldsOf, lineOf, listOf, nameInMessage, numberOf, wordOf } from '../src/client/model/fields.ts'

it.each([
  ['pnpm vitest run tree', [{ words: ['pnpm', 'vitest', 'run', 'tree'] }]],
  ['pnpm exec vitest run "a b" --name=\'c d\'', [{ words: ['vitest', 'run', 'a b', '--name=c d'] }]],
  ['cd packages/ui && CI=1 npx --yes vitest run', [{ words: ['vitest', 'run'], directory: 'packages/ui' }]],
  ['git commit -m "fix; a && b" && pnpm test', [{ words: ['git', 'commit', '-m', 'fix; a && b'] }, { words: ['pnpm', 'test'] }]],
  ['cd a', []],
])('takes %s apart', (command, lines) => {
  const read = readCommandLine(command)
  // Operators inside quotes make the split unsure, so such a line may be left alone, but never read wrongly.
  if (read !== undefined) expect(read).toEqual(lines)
  if (!command.includes('fix;')) expect(read).toEqual(lines)
})

it.each([
  'pnpm test | tee log', 'pnpm test > out.txt', 'for f in *; do pnpm test; done', 'pnpm test $(ls)', 'pnpm test "$DIR"', 'pnpm test &',
  'pnpm test\nrm x', 'echo `date`',
])('leaves %s alone', (command) => {
  expect(readCommandLine(command)).toBeUndefined()
})

it('reads the exit code from the last line, removes colors, and leaves a huge output alone', () => {
  expect(commandRun('1', 'x', '\u001B[32mok\u001B[0m\r\ndone\n[exit code: 2]')).toMatchObject({ output: 'ok\ndone', exitCode: 2 })
  expect(commandRun('1', 'x', 'ok')?.exitCode).toBeUndefined()
  expect(commandRun('1', 'x', '…\nlog', true)).toMatchObject({ output: 'log', isCut: true })
  expect(readCommandLine('cd app && tsc ; jest')?.map(line => line.directory)).toEqual(['app', 'app'])
  expect(commandRun('1', 'x', 'x'.repeat(1_000_001))).toBeUndefined()
  expect(plainOutput('\u001B]8;;http://a\u0007link\u001B]8;;\u0007')).toBe('link')
})

it('reads untrusted fields or nothing', () => {
  expect([fieldsOf([1]), fieldsOf(null), fieldsOf({ a: 1 })]).toEqual([{}, {}, { a: 1 }])
  expect([listOf('ab'), listOf([1])]).toEqual([[], [1]])
  expect([lineOf('  a\nb '), lineOf(' '), lineOf(3), lineOf('x'.repeat(400))?.length]).toEqual(['a b', undefined, undefined, 301])
  expect([numberOf('3'), numberOf(Number.NaN), numberOf(3)]).toEqual([undefined, undefined, 3])
  expect([wordOf('a', ['a', 'b']), wordOf('c', ['a', 'b'])]).toEqual(['a', undefined])
  expect(nameInMessage('x'.repeat(200))).toHaveLength(121)
})
