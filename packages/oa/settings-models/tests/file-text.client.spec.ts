/** What is wrong with a settings file is told by its line, in words a user knows. */
import { expect, it } from 'vitest'
import { lineInJson, lineInToml, readJson, readToml } from '../src/client/file-text.ts'

const told = (reading: ReturnType<typeof readJson>): string => ('problem' in reading ? `${String(reading.problem.line)} ${reading.problem.why}` : 'fine')

it.each([
  ['{\n  "a": 1\n}', 'fine'],
  ['', '1 empty'],
  ['[]', '1 notObject'],
  ['{\n  "a": 1\n  "b": 2\n}', '2 commaMissing'],
  ['{\n  "env": {\n    "A": "x"\n    "B": "y"\n  }\n}', '3 commaMissing'],
  ['{\n  "a": {}\n  "b": 2\n}', '2 commaMissing'],
  ['{\n  "a": 1,\n}', '2 commaExtra'],
  ['{\n  "a": [1, 2,]\n}', '2 commaExtra'],
  ['{\n  "a": 1,,\n  "b": 2\n}', '2 commaExtra'],
  ['{\n  "a": 1', '2 unclosed'],
  ['{\n  "a": {\n    "b": 1\n  }\n', '4 unclosed'],
  ['{\n  "a": "x,\n  "b": 2\n}', '2 quote'],
  ['{\n  "a: 1,\n  "b": 2\n}', '2 quote'],
  ['{\n  "a" 1\n}', '2 colon'],
  ['{\n  a: 1\n}', '2 nameQuote'],
  ['{\n  "b": 1,\n  a: 1\n}', '3 nameQuote'],
  ['{\n  "a": yes\n}', '2 malformed'],
  ['{\n  "a": [1, 2}\n}', '2 bracket'],
  ['{\n  "a": 1\n}\n}', '4 extra'],
])('tells where JSON stops being JSON: %j', (text, expected) => {
  expect(told(readJson(text))).toBe(expected)
})

it.each([
  ['model = "x"\n[agents]\nmax_depth = 1\n', 'fine'],
  ['', 'fine'],
  ['model = "x"\nweb_search = "live\n[agents]\n', '2 quote'],
  ['model = "x"\nweb_search\n', '2 pair'],
  ['model = "x"\n[agents\nmax_depth = 1\n', '2 tableBracket'],
  ['model = "x"\nweb_search = live\n', '2 malformed'],
  ['model = "x"\nmodel = "y"\n', '2 twice'],
])('tells where TOML stops being TOML: %j', (text, expected) => {
  expect(told(readToml(text))).toBe(expected)
})

it('tells the line a value stands on', () => {
  const json = '{\n  "env": {\n    "A": "x"\n  },\n  "models": [\n    { "id": "a" },\n    {\n      "id": "b"\n    }\n  ]\n}'
  expect([['env', 'A'], ['models', 1, 'id'], ['models', 0], ['none']].map(path => lineInJson(json, path))).toEqual([3, 8, 6, 1])
  const toml = 'model = "x"\n\n[mcp_servers.docs]\nurl = "https://x"\nhttp_headers = { Authorization = "y" }\n\n[mcp_servers."a b".env]\nKEY = "z"\n'
  expect([['model'], ['mcp_servers', 'docs', 'http_headers', 'Authorization'], ['mcp_servers', 'a b', 'env', 'KEY']].map(path => lineInToml(toml, path))).toEqual([1, 5, 8])
})
