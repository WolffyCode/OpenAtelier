/** The ways to get a CLI going. @module */
import type { Context } from '@deepseek-ai/cordis'
import type { CliStep } from '@openatelier/chat-composer-model'
import type {} from '@openatelier/settings-models/client/setup'

/**
 * Do the step that gets a CLI going.
 * @param ctx - the plugin's context.
 * @param step - the step.
 */
export function takeStep(ctx: Context, { cli: { id }, step, supplierId }: CliStep): void {
  const setup = ctx.get('cliSetup')
  if (step === 'add') setup?.add(id)
  else if (step === 'turnOn') setup?.turnOn(id)
  else if (step === 'addProvider') setup?.showProvider(id)
  else if (step === 'fillKey') setup?.showProvider(id, supplierId)
  else setup?.showCli(id)
}
