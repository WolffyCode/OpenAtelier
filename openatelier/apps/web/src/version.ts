import { readFileSync } from 'node:fs'

/** Each version keeps a terminal process of its own, beside those of the versions before it. */
export const version: string = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version
