/**
 * `@openatelier/shell/client/boot`: the boot screen the web entry draws before any plugin runs (S16 二). No framework and
 * nothing of the plugins' runtime: it reads only what the shell left on the device and the shell's own tokens and copy.
 * @module @openatelier/shell/client/boot
 */
export { OpenAtelierBootScreen, type BootScreenOptions } from './screen.ts'
