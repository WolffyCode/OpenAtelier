import { readFileSync } from 'node:fs'

function read(name: string): { cols: number; rows: number; raw: string } {
  return JSON.parse(readFileSync(new URL(`fixtures/${name}.json`, import.meta.url), 'utf8'))
}

// Each successive frame in this session includes the preceding output only once.
const ask = read('claude-ask')
const work = read('claude-work')
const done = read('claude-done')
work.raw = ask.raw + work.raw
done.raw = work.raw + done.raw
export const recordings = { ask, work, done, shell: read('shell'), dev: read('dev') }
