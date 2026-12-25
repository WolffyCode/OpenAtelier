import { clientBundle } from '../../client/tsdown.client.ts'

export default clientBundle(import.meta.dirname, ['lib/types/index.js'], {
  hostPhase: true,
  lib: {
    // The pictures ship as tsc's output (`./client/looks`), which each page's package bundles with their stylesheet.
    copy: [{ from: 'src/client/Looks.module.css', to: 'lib/types/client' }],
  },
})
