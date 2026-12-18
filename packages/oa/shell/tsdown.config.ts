import { clientBundle } from '../../client/tsdown.client.ts'

export default clientBundle(import.meta.dirname, ['lib/types/index.js'], {
  lib: {
    copy: [
      { from: 'src/client/assets/fonts/*-OFL.txt', to: 'lib/licenses' },
      // The place chooser ships as tsc's output (`./client/place-chooser`), which its callers bundle with its stylesheet.
      { from: 'src/client/PlaceChooser.module.css', to: 'lib/types/client' },
    ],
  },
})
