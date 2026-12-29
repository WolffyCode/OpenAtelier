# Workspace layout

Open a store with the canonical private data root and verified instance and workspace IDs. The bridge holds the exclusive runtime lease. All windows share its synchronous revision check and atomic replacement. Never call the store after releasing that lease.

Each scope has one private JSON file. The file contains a format identifier, integrity checksum and revisioned document. The canvas owns its document structure. Treat a failed read as unavailable and keep the existing file. Recover from a stale save by loading the current version and reconciling pending changes. The store never merges documents.

The temporary file is flushed before rename. An abrupt process exit can leave an unused temporary file. Publishing a rename does not guarantee survival of physical disk failure. Conversation timelines and message delivery receipts stay with the native service.
