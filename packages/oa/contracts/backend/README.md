# OpenAtelier backend protocol

The client and the service import `@openatelier/contracts-backend`. The package validates browser requests and public configuration summaries. It opens no sockets, starts no processes and stores no conversation data. Native conversation types come from Paseo 0.22.4 at compile time.

## Use

Exchange `oa:hello` with protocol `oa:1` on an authenticated connection. `parseClientFrame` validates the envelope, not the operation. The gateway selects a row from `capabilities` and applies its argument rules from `@openatelier/contracts-backend/arguments`. An unknown method or invalid argument fails only that operation.

`pass`, `watch` and `store` take positional arguments from the corresponding Paseo method. `wireArguments` drops omitted trailing arguments and rejects holes before JSON can turn them into `null`. The gateway enforces the row's argument count and rejects `requestId`, `subscribe`, `signal` and `onEvent` only on the designated options argument. It does not validate the business payload or filter the result. `own`, `feed` and `duplex` use the owning domain's schemas instead.

Keep the connection's subscription ID separate from the native observation ID. A watch delivers `snapshot` and `update` items in order. A state subscription has at most one outstanding snapshot; acknowledge it when consumed. `pending` travels as an array and `error` as error fields. An error *in* the state does not end a subscription. Closing a subscription does not cancel a turn.

Successful results distinguish an absent `value` (`undefined`) from `null`. Use `remoteError` and `restoreError` for native failures; they preserve diagnostics and nested causes without forwarding Error stacks. Never automatically retry a write after losing its receipt.

## Local checks

With Node 24 and pnpm 11.28.5, run `pnpm -C packages/oa install --frozen-lockfile` then `pnpm -C packages/oa check` from the repository root. The workspace lists each enabled package explicitly. Use `pnpm -C packages/oa dev` to rebuild the protocol on source changes.

## Connection state

`methods.bootstrap` returns the instance ID, connection status and workspace. Read the native provider snapshot separately with `methods.providers`. No earlier bootstrap, provider lookup or agent lookup is required to make a call.

## Workspace data

An authenticated page can load the current layout with `methods.loadLayout` even when the conversation service is unavailable. `methods.history` returns the native directory, including `entries[].agent` and `pageInfo`. The layout document is a JSON object serialized as a string. Its wire encoding is limited to 7 MiB. The canvas validates the content before display. Save `{ revision, layout }` using the revision returned by the store. The document is shared across workspaces in the same data root. A fresh store has revision zero and a null document. A successful write returns the new snapshot. A stale revision fails with `oa:error.conflict`.

## Business APIs

The authenticated connection also carries a plugin client. Catalog observation begins with a complete snapshot. Calls and observations identify the API and its arguments. The gateway checks grants and dependencies. Direct declarations carry a `method` instead of object schemas. Releasing an observation ends that observation alone. A lost invocation receipt is unconfirmed and must never trigger an automatic replay.

## Host-only changes

The settings host holds its own `PluginManagement` interface. The application never adds it to the shared plugin client. Each apply request carries the reviewed revision, one management API identifier and its validated input. The private reply contains the updated settings catalog or a bounded public failure. Browser trust flags are not protocol fields.
