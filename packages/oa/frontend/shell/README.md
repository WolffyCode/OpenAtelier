# OpenAtelier application shell

The browser mounts one shell for an authenticated instance and workspace. Each board retains its camera, cards, tabs and four edge bars. Closing a view never cancels a conversation. The shell wires keyboard commands, menus, notices and history search to the active canvas and hosts the conversation component through explicit lifecycle functions.

Layout writes are serialized by acknowledged revision. The writer coalesces local edits and suspends on disconnect. A rejected write keeps the unsaved document and prevents automatic overwrite. Loading validates the complete document, including recoverable boards. Invalid records are never replaced with defaults. This document does not store transcripts.

Geometry and styling come from OpenAtelier V2 shell, canvas, search and notification surfaces. The in-memory index and Chinese initial matcher have no runtime framework dependencies. See NOTICE for origin and license details.
