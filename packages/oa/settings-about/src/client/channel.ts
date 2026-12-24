/** Which of the applications a build is: release, beta, alpha and dev are installed side by side. */

/** One application. */
export type Channel = 'release' | 'beta' | 'alpha' | 'dev'

/** The end of an application's name, after the product's. */
const NAME_ENDS: Readonly<Record<string, Channel>> = { '': 'release', 'Beta': 'beta', 'Alpha': 'alpha', 'Dev': 'dev' }

/**
 * Read the application off its name.
 * @param application - the application's name, as the build was given it.
 * @param product - the product's name.
 * @returns the application; undefined for a name that is none of them, such as that of a trial build.
 */
export function channelOf(application: string | undefined, product: string): Channel | undefined {
  if (application?.startsWith(product) !== true) return undefined
  return NAME_ENDS[application.slice(product.length).trim()]
}
