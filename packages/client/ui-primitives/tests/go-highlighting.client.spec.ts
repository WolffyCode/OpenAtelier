/** Go regex matching runs in a terminable source-mode worker, not on the test runner's event loop. */
import { Worker } from 'node:worker_threads'
import { expect, it } from 'vitest'
import { patchGoGrammar } from '../src/client/markdown/highlight.ts'
import { GO_SOURCE } from './go-source.ts'

it('highlights struct comments with braces without blocking settled or streaming code', async () => {
  // The worker and highlight.ts use erasable syntax and only package-name imports, so Node loads them directly.
  const worker = new Worker(new URL('./go-highlighting.worker.ts', import.meta.url))
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const result = await new Promise<unknown>((resolve, reject) => {
      const fail = (message: string): void => { reject(new Error(message)) }
      timer = setTimeout(() => { fail('Go grammar did not load within 120 seconds') }, 120_000)
      worker.on('message', (reply: unknown) => {
        if (reply !== 'loaded') {
          resolve(reply)
          return
        }
        clearTimeout(timer)
        // Bound runaway synchronous matching once imports and grammar loading are done.
        timer = setTimeout(() => { fail('Go highlighting did not complete within 10 seconds') }, 10_000)
      })
      worker.once('error', reject)
      worker.once('exit', (code) => { fail(`Go highlighting worker exited before its reply: ${code}`) })
    })
    expect(result).toMatchObject({ text: GO_SOURCE, streamingMatchesSettled: true })
    expect(result).toHaveProperty('html', expect.stringContaining('var(--dsw-code-'))
    expect((result as { colored: string[][] }).colored).toMatchInlineSnapshot(`
      [
        [
          "package:purple",
          "example:yellow",
        ],
        [],
        [
          "type:purple",
          "Record:yellow",
          "struct:purple",
        ],
        [
          "// docs: {id} explains the ordinary field names for an example record ending here:comment",
        ],
        [
          "Value:red",
          "int:purple",
        ],
        [],
        [],
        [
          "type:purple",
          "Inline:yellow",
          "struct:purple",
          "Name:red",
          "string:purple",
          "Count:red",
          "int:purple",
        ],
        [
          "type:purple",
          "Nested:yellow",
          "struct:purple",
          "Flags:red",
          "map:purple",
          "string:purple",
          "struct:purple",
          "Child:red",
          "struct:purple",
          "Value:red",
          "int:purple",
        ],
        [
          "type:purple",
          "OneLineFields:yellow",
          "struct:purple",
          "A:red",
          "B:red",
          "int:purple",
          "C:red",
          "chan:purple",
          "<-:cyan",
          "struct:purple",
          "D:red",
          "string:purple",
          "sync:yellow",
          "Mutex:yellow",
        ],
        [
          "type:purple",
          "SplitOneLine:yellow",
          "struct:purple",
          "A:red",
          "int:purple",
          "B:yellow",
          "string:purple",
        ],
        [],
        [
          "var:purple",
          "stressFoo14:red",
          "=:yellow",
          "struct:purple",
          "Host:red",
          "string:purple",
          "Port:yellow",
          "int:purple",
          "Tags:yellow",
          "string:purple",
        ],
        [],
        [
          "type:purple",
          "Many:yellow",
          "struct:purple",
          "F0:red",
          "int:purple",
          "F1:red",
          "int:purple",
          "F2:red",
          "int:purple",
          "F3:red",
          "int:purple",
          "F4:red",
          "int:purple",
          "F5:red",
          "int:purple",
          "F6:red",
          "int:purple",
          "F7:red",
          "int:purple",
          "F8:red",
          "int:purple",
          "F9:red",
          "int:purple",
          "F10:red",
          "int:purple",
          "F11:red",
          "int:purple",
          "F12:red",
          "int:purple",
          "F13:red",
          "int:purple",
          "F14:red",
          "int:purple",
          "F15:red",
          "int:purple",
          "F16:red",
          "int:purple",
          "F17:red",
          "int:purple",
          "F18:red",
          "int:purple",
          "F19:red",
          "int:purple",
          "F20:red",
          "int:purple",
          "F21:red",
          "int:purple",
          "F22:red",
          "int:purple",
          "F23:red",
          "int:purple",
          "Child:red",
          "struct:purple",
          "X:red",
          "int:purple",
        ],
        [
          "type:purple",
          "Open:yellow",
          "struct:purple",
          "field:red",
          "field:yellow",
          "field:yellow",
          "field:yellow",
          "field:yellow",
          "field:yellow",
          "field:yellow",
          "field:yellow",
          "field:yellow",
          "field:yellow",
          "field:yellow",
          "field:yellow",
          "field:yellow",
          "field:yellow",
          "field:yellow",
          "field:yellow",
          "field:yellow",
          "field:yellow",
          "field:yellow",
          "field:yellow",
          "field:yellow",
          "field:yellow",
          "field:yellow",
          "field:yellow",
          "field:yellow",
          "field:yellow",
          "field:yellow",
          "field:yellow",
          "field:yellow",
          "field:yellow",
          "field:yellow",
          "field:yellow",
          "field:yellow",
          "field:yellow",
          "field:yellow",
          "field:yellow",
          "field:yellow",
          "field:yellow",
          "field:yellow",
          "field:yellow",
          "field:yellow",
          "field:yellow",
          "field:yellow",
          "field:yellow",
          "field:yellow",
          "field:yellow",
          "field:yellow",
          "field:yellow",
        ],
      ]
    `)
  } finally {
    clearTimeout(timer)
    await worker.terminate()
  }
}, 150_000)

it('patches exactly the vendored struct-field rule and rejects a grammar without it', async () => {
  const { default: grammars } = await import('@shikijs/langs/go')
  const other = { name: 'go-embedded', scopeName: 'source.go.embedded', patterns: [], repository: {} }
  const before = grammars[0]?.repository.struct_variables_types_fields?.patterns
  const patched = patchGoGrammar([...grammars, other])
  const after = patched[0]?.repository.struct_variables_types_fields?.patterns
  const changed = after?.flatMap((rule, index) => rule === before?.[index] ? [] : [[before?.[index]?.match, rule.match]])
  expect(changed).toEqual([[
    expect.stringContaining('[^"/`\\s]+;?'),
    '(?:(?<=\\{)([^/\\`"]*[^\\s/\\`"])\\s*(?=\\}))',
  ]])
  expect(patched[1]).toBe(other)
  for (const repository of [{}, { struct_variables_types_fields: {} }]) {
    expect(() => patchGoGrammar([{ name: 'go', scopeName: 'source.go', patterns: [], repository }]))
      .toThrow('expected exactly one Go struct-field rule to patch for worlpaker/go-syntax#25, found 0')
  }
  expect(() => patchGoGrammar([other])).toThrow('found 0')
})
