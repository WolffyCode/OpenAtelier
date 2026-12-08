import type { Context } from '@openatelier/sdk';
import { registerRenderers } from './renderers.ts';

export const inject = ['chatRenderers'];

export function apply(ctx: Context): void {
  registerRenderers(ctx);
}
