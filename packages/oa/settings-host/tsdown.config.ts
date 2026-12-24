import { clientBundle } from '../../client/tsdown.client.ts'

export default clientBundle(import.meta.dirname, ['lib/types/index.js'], {
  lib: {
    // `./client/restart` ships as tsc's output, which the About page bundles with its stylesheet.
    copy: [{ from: 'src/client/InterruptedList.module.css', to: 'lib/types/client' }],
  },
})
