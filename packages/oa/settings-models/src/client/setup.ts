/**
 * Getting a CLI going from outside its settings pages, such as from a conversation that cannot go on without it.
 * @module @openatelier/settings-models/client/setup
 */

/** `ctx.cliSetup`. What it does shows in the agent directory; what the user has to fill in opens on its page. */
export interface CliSetupService {
  /**
   * Have a CLI again that was removed. One that runs on nothing without a key opens the page that asks for it.
   * @param cliId - the CLI.
   */
  add(cliId: string): void
  /**
   * Offer a CLI again that was turned off.
   * @param cliId - the CLI.
   */
  turnOn(cliId: string): void
  /**
   * Open the page of one of a CLI's providers.
   * @param cliId - the CLI.
   * @param providerId - the provider; undefined to add one.
   */
  showProvider(cliId: string, providerId?: string): void
  /**
   * Open the page of a CLI, which says what is wrong with it.
   * @param cliId - the CLI.
   */
  showCli(cliId: string): void
  /** Open the page that lists every CLI that can be added. */
  showAdd(): void
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Getting a CLI going, provided by `@openatelier/settings-models`. */
    cliSetup: CliSetupService
  }
}
