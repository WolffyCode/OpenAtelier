/** JSON request types specific to the directory transport. */
import type { Cursor } from '@openatelier/agent-contracts/public'

/** Missing cursor requests the current window. */
export interface Resume { readonly from?: Cursor }
