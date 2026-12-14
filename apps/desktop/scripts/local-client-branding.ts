/** Public desktop branding shared by local client builds and package verification. */
import { desktopIdentity } from '@openatelier/identity'

/** Resolve the package channel independently of inherited client overrides.
 * @param environment Packaging environment selecting the desktop channel.
 * @returns Public window title and product name embedded into client artifacts.
 */
export function localClientBranding(environment: NodeJS.ProcessEnv) {
  const identity = desktopIdentity(environment.OA_DESKTOP_CHANNEL)
  return { DSH_CLIENT_TITLE: identity.appName, DSH_CLIENT_PRODUCT_NAME: identity.productName }
}
