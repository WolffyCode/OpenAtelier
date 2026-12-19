import { clientBundle } from '../../client/tsdown.client.ts'

export default clientBundle(import.meta.dirname, ['lib/types/index.js'], {
  lib: {
    copy: [
      // The quiet scrollbar ships as tsc's output (`./client/quiet-scroll`), which its callers bundle with its stylesheet.
      { from: 'src/client/QuietScroll.module.css', to: 'lib/types/client' },
    ],
  },
})
