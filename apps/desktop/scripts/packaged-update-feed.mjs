/** The update feed a package carries: OpenAtelier's own releases instead of the DeepSeek deployment it is built like. */
import { desktopIdentity, desktopUpdateFeedUrl } from '@openatelier/identity'
import { resolveDesktopAutoUpdateConfig } from '@deepseek-ai/dsh-desktop-publisher/desktop-auto-update-environment.mjs'

/**
 * Resolve the feed written into one package. A test deployment keeps its own address.
 * @param {NodeJS.ProcessEnv} env - Packaging environment.
 * @param {NodeJS.Platform} platform - Target platform.
 * @param {string} arch - Target architecture.
 * @returns {ReturnType<typeof resolveDesktopAutoUpdateConfig>} The deployment, with the address its packages read.
 */
export function resolvePackagedUpdateFeed(env, platform, arch) {
  const update = resolveDesktopAutoUpdateConfig(env, platform, arch)
  if (update.environment !== 'production') return update
  return { ...update, publicUrl: desktopUpdateFeedUrl(desktopIdentity(env.OA_DESKTOP_CHANNEL).channel, update.target) }
}
