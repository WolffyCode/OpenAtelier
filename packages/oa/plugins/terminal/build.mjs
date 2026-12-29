import { buildSync } from 'esbuild'

// The web entry consumes JavaScript only. Ship the pinned xterm stylesheet with its owner.
buildSync({
  entryPoints: ['src/client/views/screen/styles.ts'],
  outdir: 'lib/client/views/screen',
  bundle: true, format: 'esm', loader: { '.css': 'text' },
})
