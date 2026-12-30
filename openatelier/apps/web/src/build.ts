/** Bundle the browser entry separately from all Node code. */
import { copyFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { buildSync } from 'esbuild'
import { chunks, fonts } from './assets.ts'

const output = new URL('./public/', import.meta.url)
const source = new URL('../../../src/client/views/fonts/', import.meta.resolve('@openatelier/plugin-chat/views'))
rmSync(output, { recursive: true, force: true })
mkdirSync(new URL('fonts/', output), { recursive: true })
mkdirSync(new URL(chunks, output))
for (const name of fonts) copyFileSync(new URL(name, source), new URL('fonts/' + name, output))

const bundle = buildSync({
  entryPoints: { chat: fileURLToPath(new URL('./browser.js', import.meta.url)) },
  platform: 'browser', target: 'es2024', format: 'esm', bundle: true, metafile: true,
  // What only the settings need arrives when they open.
  splitting: true, chunkNames: chunks + '[name]-[hash]', outdir: fileURLToPath(output),
  define: { 'process.env.NODE_ENV': '"production"' },
})
writeFileSync(new URL('./browser-meta.json', import.meta.url), JSON.stringify(bundle.metafile))
