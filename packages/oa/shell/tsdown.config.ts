import { clientBundle } from '../../client/tsdown.client.ts'

export default clientBundle(import.meta.dirname, ['lib/types/index.js'], {
  lib: {
    copy: [{ from: 'src/client/assets/fonts/*-OFL.txt', to: 'lib/licenses' }],
  },
})
