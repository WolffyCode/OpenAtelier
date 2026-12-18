/**
 * Web shell library entry. The shell's product is {@link AppWebEntry} —
 * apps/web's Vite entry runs it against #root with the product's boot screen.
 * The fiber-state projection remains internal; the static module table and its
 * platform words form the package's build-time contract.
 * @module @deepseek-ai/dsh-client-web
 */

export { AppWebEntry, type BootSeams } from './boot.ts'
export { PlainBootScreen, type BootScreen } from './boot-screen.ts'
export { getStaticModules } from './seed.ts'
export { PLATFORM_MODULES, PRELOADED_CLIENT_EXTERNALS, type PlatformModule } from './platform.ts'
export { applyIndexInjections } from './apply-injections.ts'
