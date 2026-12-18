import { clientBundle } from '../../client/tsdown.client.ts'

export default clientBundle(import.meta.dirname, ['lib/types/index.js'], {
  lib: {
    copy: [
      { from: 'src/client/assets/fonts/*-OFL.txt', to: 'lib/licenses' },
      // The boot screen ships as tsc's output (`./client/boot`), which the web entry bundles with its stylesheets beside it.
      { from: 'src/boot/screen.module.css', to: 'lib/types/boot' },
      { from: 'src/client/Bars.module.css', to: 'lib/types/client' },
      // The place chooser ships as tsc's output (`./client/place-chooser`), which its callers bundle with its stylesheet.
      { from: 'src/client/PlaceChooser.module.css', to: 'lib/types/client' },
    ],
  },
})
