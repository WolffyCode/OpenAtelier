import type { PluginManifest } from '../types.ts'
export { chatApis } from './chat.ts'
import { chatApis } from './chat.ts'
import { managementApis } from './management.ts'

/** Management uses the same registry as installed capabilities. The host supplies authentication and origin. */
export const publicManifest: PluginManifest = {
  id:'oa:core',name:'OpenAtelier',version:'1.0.0',permissions:[],contributes:[],
  apis: [...Object.values(chatApis), ...managementApis],
}
