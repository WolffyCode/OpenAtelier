import { build } from 'esbuild'

// Sandboxed preload scripts can only require Electron itself.
await build({
  entryPoints: ['src/updates.ts', 'src/preload.ts'],
  outdir: process.argv[2], outExtension: { '.js': '.cjs' },
  bundle: true, platform: 'node', format: 'cjs', target: 'node24',
  define: { OA_PACKAGED_FEED: JSON.stringify(process.argv[3]) },
  external: ['electron'], legalComments: 'eof',
})
