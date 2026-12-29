# Shared canvas layout

Call `openLayout(dataRoot)` once during application assembly with the canonical private data root. Register its `backend` alongside the conversation bridge. The private runtime holds the exclusive lease. All windows share the synchronous revision check and atomic replacement.

The store writes `layout/layout.json` for the whole data root. A snapshot contains only `revision` and the serialized `layout`. Switching the conversation workspace does not select another file. A stale save fails; reload and reconcile pending changes before trying again.

`openTabs()` returns a source of `{ revision, tabs }`. Before the first load or after a failed read its snapshot is `null`, not an empty list. Hidden boards count; closed cards and deleted boards do not. Only successful saves publish edits.

The temporary file is flushed before rename. An abrupt process exit can leave an unused temporary file. Publishing a rename does not guarantee survival of physical disk failure. Conversation timelines and message delivery receipts stay with the native service.
