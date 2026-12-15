/** Public desktop branding shared by local client builds and package verification. */
import { desktopIdentity } from '@openatelier/identity'
import { resolveDesktopBuildVersion } from './desktop-build-version.mjs'

/** Resolve the package channel independently of inherited client overrides.
 * @param environment Packaging environment selecting the desktop channel.
 * @returns Public window title, product name and displayed build version.
 */
export function localClientBranding(environment: NodeJS.ProcessEnv) {
  const identity = desktopIdentity(environment.OA_DESKTOP_CHANNEL)
  return {
    DSH_CLIENT_TITLE: identity.appName, DSH_CLIENT_PRODUCT_NAME: identity.productName,
    DSH_CLIENT_PRODUCT_VERSION: resolveDesktopBuildVersion(environment, identity.productVersion),
  }
}
