import { clientBundle } from '../../client/tsdown.client.ts'

export default clientBundle(import.meta.dirname, ['lib/types/index.js'], {
  lib: {
    copy: [
      // The parts of a page ship as tsc's output (`./client/parts`), which each page's package bundles with their stylesheet.
      { from: 'src/client/SettingsParts.module.css', to: 'lib/types/client' },
      { from: 'src/client/SettingsHeadings.module.css', to: 'lib/types/client' },
      { from: 'src/client/SettingsForm.module.css', to: 'lib/types/client' },
      { from: 'src/client/SettingsGallery.module.css', to: 'lib/types/client' },
    ],
  },
})
