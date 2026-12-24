import type { DesktopAutoUpdateConfig } from '@deepseek-ai/dsh-desktop-publisher/desktop-auto-update-environment.mjs'

/**
 * Resolve the feed written into one package. A test deployment keeps its own address.
 * @param env - Packaging environment.
 * @param platform - Target platform.
 * @param arch - Target architecture.
 * @returns The deployment, with the address its packages read.
 */
export function resolvePackagedUpdateFeed(env: NodeJS.ProcessEnv, platform: NodeJS.Platform, arch: string): DesktopAutoUpdateConfig
