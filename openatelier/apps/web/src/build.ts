/** Bundle the browser entry separately from all Node code. */
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { buildSync } from 'esbuild'
import { fonts } from './assets.ts'

const output = new URL('./public/', import.meta.url)
const source = new URL('../../../src/client/views/fonts/', import.meta.resolve('@openatelier/plugin-chat/views'))
mkdirSync(new URL('fonts/', output), { recursive: true })
for (const name of fonts) copyFileSync(new URL(name, source), new URL('fonts/' + name, output))

const bundle = buildSync({
  entryPoints: [fileURLToPath(new URL('./browser.js', import.meta.url))],
  platform: 'browser', target: 'es2024', format: 'esm', bundle: true, metafile: true,
  outfile: fileURLToPath(new URL('chat.js', output)),
})
writeFileSync(new URL('./browser-meta.json', import.meta.url), JSON.stringify(bundle.metafile))
