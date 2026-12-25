import { clientBundle } from '../../client/tsdown.client.ts'

export default clientBundle(import.meta.dirname, ['lib/types/index.js'], {
  hostPhase: true,
  lib: {
    // `./client/parts` ships as tsc's output, which each page's package bundles with its stylesheet.
    copy: [{ from: 'src/client/ThingIcon.module.css', to: 'lib/types/client' }],
  },
})
