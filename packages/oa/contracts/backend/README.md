# OpenAtelier backend protocol

The client and the service import `@openatelier/contracts-backend`. The package validates browser requests and public configuration summaries. It opens no sockets, starts no processes and stores no conversation data. Native conversation types come from Paseo 0.22.4 at compile time.

## Use

Exchange `oa:hello` with protocol `oa:1` on an authenticated connection before accepting calls. Pass decoded JSON to `parseClientFrame` for envelope validation. The gateway looks up the capability and validates arguments separately with `parseArguments` from `@openatelier/contracts-backend/arguments`. Invalid arguments fail only that call or stream. Check the caller's access to the instance, workspace and `targetAgent(frame)` before dispatch. For approval, check that the original simple tool request is still pending for that agent. The validator cannot check ownership or the state of a live request.

Keep the connection's subscription ID separate from the native observation ID. Use `timelineFrame` with the authorized agent and the original observation item. Release the observation on close or disconnect. Cancelling a turn is a separate call. Successful cancellation returns JSON null and the native events determine the turn's outcome. Check a write with a lost receipt before retrying it.

## Local checks

With Node 24 and pnpm 11.28.5, run `pnpm -C packages/oa install --frozen-lockfile` then `pnpm -C packages/oa check` from the repository root. The workspace lists each enabled package explicitly. Use `pnpm -C packages/oa dev` to rebuild the protocol on source changes.

## Provider identity

The bootstrap summary gives the exact native provider ID, adapter family, selected model and current availability. Use the ID unchanged when creating a conversation. The request parser checks its syntax. Only the trusted deployment determines which IDs are available. Each family can supply one selection. Derived selections require an explicit model and cannot be mixed with built-in selections.

Use `matchesProvider` against the selected entry when restoring an agent. The outer session and stream use the selected ID. A pending command request carries the underlying adapter family. Use `supportsPermission` with the trusted selection and the current agent's provider. The backend must still verify the agent and unique pending request ID before submitting a one-time decision.

## Workspace data

A ready connection can list selectable conversations with `methods.history` and load the current layout with `methods.loadLayout`. The layout document is a JSON object serialized as a string. Its wire encoding is limited to 7 MiB. The canvas validates the content before display. Save `{ revision, layout }` using the revision returned by the store. The document is shared across workspaces in the same data root. A fresh store has revision zero and a null document. A successful write returns the new snapshot. A stale revision fails with `oa:error.conflict`.

## Business APIs

The authenticated connection also carries a plugin client. Catalog observation begins with a complete snapshot. Calls and observations identify the API and its arguments. The gateway supplies the caller identity, looks up the current declaration, and checks argument and result schemas. Releasing an observation ends that observation alone. A lost invocation receipt is unconfirmed and must never trigger an automatic replay.

## Host-only changes

The settings host holds its own `PluginManagement` interface. The application never adds it to the shared plugin client. Each apply request carries the reviewed revision, one management API identifier and its validated input. The private reply contains the updated settings catalog or a bounded public failure. Browser trust flags are not protocol fields.
