/** What a window may ask about the Host's computer. */
import type { Context } from '@deepseek-ai/cordis'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type { PowerSupport } from './types.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    oaPower: Power
  }
}

/** Tells what this computer can do. Whether it is wanted is a setting of the plugin. */
export class Power extends TypertRemoteService {
  /**
   * @param ctx - deployment context.
   * @param support - what this computer can do.
   */
  constructor(ctx: Context, private readonly support: PowerSupport) {
    super(ctx, 'oaPower')
  }

  /**
   * Tell what this computer can do.
   * @returns its abilities, the same for as long as the Host runs.
   */
  @Remote
  describe(): Promise<PowerSupport> {
    return Promise.resolve(this.support)
  }
}
