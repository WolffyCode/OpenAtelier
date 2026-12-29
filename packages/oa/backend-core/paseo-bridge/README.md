# Private conversation bridge

Call `startPaseoBridge` with [local settings](../configuration/README.md) and combine its `backend` with the layout backend before starting the authenticated gateway. The gateway validates requests with the [backend protocol](../../contracts/backend/README.md). Keep the bridge in the application until shutdown. Stop the gateway first and await `bridge.close()` to release observations and stop the [private runtime](../../paseo-service/runtime/README.md).

Each connection must match the original native server ID and workspace ID. The bridge checks the current agent row before reading history, subscribing, sending, cancelling or answering a permission. The native catalog must report the selected ID, expected source, enabled and ready status and a selectable configured model. A loading provider appears unavailable until a later bootstrap query confirms readiness.

## Model experience

Creating a conversation submits the first prompt once through Paseo's creation lifecycle. Keep the same UUID, idempotency key, initial message ID and intent for a retry. The native service owns the durable receipt and conversation history. A follow-up uses its own message ID. The bridge passes message text to the native client unchanged. Paseo 0.22.4 trims surrounding whitespace from the initial prompt before delivery and recording.

When you send, the selected provider receives your prompt and workspace context and may send them to its configured service. A derived entry retains its external ID for creation, recovery, history and stream events. Its adapter family determines the approval mode and the identity inside a pending permission request. The bridge uses Claude's default mode or Codex's default user approval flow. Only a pending simple Bash or CodexBash command supports a one-time allow or deny decision. Structured questions, custom actions and persistent grants are unavailable. Closing the observation leaves the turn running. Cancel the turn explicitly to request a stop. Removing a provider from startup settings prevents new use through the bridge and leaves existing local data in place.

## Recovery and limits

A lost write receipt requires checking the original agent before deciding whether to retry. After disconnection, bootstrap again, verify the target, open a new observation and fetch history with the last confirmed cursor. Each observation has a single reader and buffers up to 128 items or 8 MiB of serialized data. Overflow ends that observation. Explicit release is idempotent.

A stored conversation can be closed while its history is still available. Sending to a closed conversation requires its original persistence handle. The native send operation resumes that session on the original agent ID.

The service tests use a local stdio fixture with the official client and daemon. They require no provider account.

## Workspace data

The private runtime exclusively leases its data root. The application registers [layout storage](../layout/README.md) independently. Layout reads and writes do not query the conversation service. Reopening a saved tab must pass the usual agent authorization.

The history directory queries native agents ordered by update time and filters each entry against the same workspace, directory, provider and mode rules as a direct open. It exposes only IDs, titles up to 2048 characters and provider names. A delegated agent includes its native parent ID only if both are visible in this workspace on the same server. Over 20 pages of 100 native entries returns an overflow error.
