# OpenAtelier backend protocol

The client and the service import `@openatelier/contracts-backend`. The package validates browser requests and public configuration summaries. It opens no sockets, starts no processes and stores no conversation data. Native conversation types come from Paseo 0.22.4 at compile time.

## Use

Exchange `oa:hello` with protocol `oa:1` on an authenticated connection before accepting calls. Pass decoded JSON to `parseClientFrame`. Check the caller's access to the instance, workspace and `targetAgent(frame)` before dispatch. For approval, check that the original simple tool request is still pending for that agent. The validator cannot check ownership or the state of a live request.

Keep the connection's subscription ID separate from the native observation ID. Use `timelineFrame` with the authorized agent and the original observation item. Release the observation on close or disconnect. Cancelling a turn is a separate call. Successful cancellation returns JSON null and the native events determine the turn's outcome. Check a write with a lost receipt before retrying it.

## Local checks

With Node 24 and pnpm 11.28.5, run `pnpm -C packages/oa install --frozen-lockfile` then `pnpm -C packages/oa check` from the repository root. The workspace lists each enabled package explicitly. Use `pnpm -C packages/oa dev` to rebuild the protocol on source changes.

## Provider identity

The bootstrap summary gives the exact native provider ID, adapter family, selected model and current availability. Use the ID unchanged when creating a conversation. The request parser checks its syntax. Only the trusted deployment determines which IDs are available. Each family can supply one selection. Derived selections require an explicit model and cannot be mixed with built-in selections.

Use `matchesProvider` against the selected entry when restoring an agent. The outer session and stream use the selected ID. A pending command request carries the underlying adapter family. Use `supportsPermission` with the trusted selection and the current agent's provider. The backend must still verify the agent and unique pending request ID before submitting a one-time decision.
