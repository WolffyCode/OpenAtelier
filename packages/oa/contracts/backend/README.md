# OpenAtelier backend protocol

The client and the service import `@openatelier/contracts-backend`. The package validates browser requests and public configuration summaries. It opens no sockets, starts no processes and stores no conversation data. Native conversation types come from Paseo 0.22.4 at compile time.

## Use

An authenticated page can subscribe to `updateApis.state` with `{}` to read the running host's version and build. The current source is `package` for a distribution and `source` for a checkout. A missing or invalid release manifest yields null version and build. A checkout has a null build and reports its Web package version only when valid, otherwise null. A distribution without an update feed reports `unsupported` and `noFeed`. The subscription requires `oa:app.manage` and is independent of the page save request `oa:app.update`.

Exchange `oa:hello` with protocol `oa:1` on an authenticated connection. `parseClientFrame` validates the envelope, not the operation. The gateway selects a row from `capabilities` and applies its argument rules from `@openatelier/contracts-backend/arguments`. An unknown method or invalid argument fails only that operation.

`pass`, `watch` and `store` take positional arguments from the corresponding Paseo method. `wireArguments` drops omitted trailing arguments and rejects holes before JSON can turn them into `null`. The gateway enforces the row's argument count and rejects `requestId`, `subscribe`, `signal` and `onEvent` only on the designated options argument. A row with `only` accepts nothing but the listed events. Otherwise the gateway does not validate the business payload or filter the result. `own`, `feed` and `duplex` use the owning domain's schemas instead.

`encode` and `decode` carry every frame from the gateway to a page. Maps, sets, dates, errors and `undefined` in a list arrive as such, wherever they occur, and an object that occurs twice stays one object. A frame without them is plain JSON. Whatever else JSON cannot hold, such as bytes or `NaN`, fails with `oa:error.unsupported`. The process of a plugin receives results in the same notation through `pack` and `unpack`. Frames to the gateway are plain JSON.

Keep the connection's subscription ID separate from the native observation ID. A watch delivers `snapshot` and `update` items in order. A state subscription has at most one outstanding snapshot; acknowledge it when consumed. An error *in* the state does not end a subscription. Closing a subscription does not cancel a turn.

A row with `act` calls that method on the object which the native method returns. A row without a plugin declaration serves only our own pages.

Successful results distinguish an absent `value` (`undefined`) from `null`. Use `remoteError` and `restoreError` for native failures; they preserve diagnostics and nested causes without forwarding Error stacks. Only an edit with a page ID and sequence number supports replay after a lost receipt.

## Local checks

With Node 24 and pnpm 11.28.5, run `pnpm -C packages/oa install --frozen-lockfile` then `pnpm -C packages/oa check` from the repository root. The workspace lists each enabled package explicitly. Use `pnpm -C packages/oa dev` to rebuild the protocol on source changes.

## Connection state

`methods.bootstrap` returns the instance ID, connection status and workspace. A ready service whose default folder is unavailable returns a null workspace and its configured path in `defaultDirectory`. Existing conversations keep their own working directories. A draft whose directory became unavailable before creation receives `oa:error.workspace-changed` with the configured `defaultDirectory`. Recheck via bootstrap before accepting a manual resubmission. Read the native provider snapshot separately with `methods.providers`. No earlier bootstrap, provider lookup or agent lookup is required to make a call.

## Workspace data

`methods.history` returns the native directory, including `entries[].agent` and `pageInfo`. The canvas belongs to the data root and is shared across workspaces. It works while the conversation service is unavailable. One encoded snapshot or edit batch is limited to 7 MiB; a larger one fails with `oa:error.overflow`.

### Shared layout records

`methods.readLayout()` subscribes to complete snapshots with the host ID, revision and flat records. Validate each snapshot with `parseLayoutFeed`. A window sends `methods.editLayout({ pageId, sequence, baseRevision, edits })` with a random page ID and increasing positive sequence. Set `baseRevision` to the revision visible at first transmission. A retry keeps all four values unchanged. Each accepted batch advances the revision even if the records are identical. If the receipt may have expired, `oa:error.receipt-expired` means the outcome is unknown. Preserve the changes for review and do not automatically resubmit with a newer revision.

`applyEdits(records, edits)` applies one ordered batch. Add a record with `add`, update fields with `set`, and remove a tab with `drop: true`. Clear an optional field with null. Use `state: { set: { draft: null }, drop: ['key'] }` to store a literal null and remove a different key. An empty card disappears after the batch. Closing a card or deleting a canvas sets its timestamp and keeps the contents for undo. To recover a single tab from a closed card, send `drop` followed by `add` with the same ID and state in the same batch. Use `orderBetween` on adjacent positions in the resulting group.

For chat tabs, `draftFields` writes the input ID and text as one field and gives each upload a separate field keyed by input ID and file ID. When replacing the draft, use `keepOtherDraftFiles` to leave other inputs’ uploads untouched. Read the winning input with `draftInput` and its files with `draftAttachments`. A late update for another ID cannot supply files for this input. Unsettled messages carry their own files in `draftMessages`.

`methods.lastView()` reads the most recently saved window view, or null when unavailable. Passing a complete `LayoutView` replaces that view. Camera, focus, visible tabs, stacking and per-tab reading positions (row ID, the words in a message, and signed offset) stay outside the shared feed.

## Business APIs

The authenticated connection also carries a plugin client. Catalog observation begins with a complete snapshot. Calls and observations identify the API and its arguments. The gateway checks grants and dependencies. Direct declarations carry a `method` instead of object schemas. Releasing an observation ends that observation alone. A lost invocation receipt is unconfirmed and must never trigger an automatic replay.

## Host-only changes

The settings host holds its own `PluginManagement` interface. The application never adds it to the shared plugin client. Each apply request carries the reviewed revision, one management API identifier and its validated input. The private reply contains the updated settings catalog or a bounded public failure. Browser trust flags are not protocol fields.
