# OpenAtelier application shell

The browser mounts one shell for an authenticated instance and workspace. Each board retains its camera, cards, tabs and four edge bars. Closing a view never cancels a conversation. The shell wires keyboard commands, menus, notices and history search to the active canvas and hosts the conversation component through explicit lifecycle functions.

Layout writes are serialized by acknowledged revision. The writer coalesces local edits and suspends on disconnect. A rejected write keeps the unsaved document and prevents automatic overwrite. Loading validates the complete document, including recoverable boards. Invalid records are never replaced with defaults. This document does not store transcripts.

Geometry and styling come from OpenAtelier V2 shell, canvas, search and notification surfaces. The in-memory index and Chinese initial matcher have no runtime framework dependencies. See NOTICE for origin and license details.

## Interface plugins

Open Settings → Interface plugins. Installed shows switchable official plugins and authorized user plugins. Marketplace reads the local plugin directory and installed catalog. Refresh rescans that directory. There is no network store.

Add accepts either a selection containing `manifest.json` and its declared modules, or the folder containing them. The browser reads only those root files. The backend service inspects the in-memory snapshot. The confirmation dialog presents the source, version, digest and requested permissions. A catalog change invalidates that confirmation. Installation requires a separate user action and leaves the plugin disabled. Editing a source file does not change an installed snapshot.

Enable only trusted code. Frontend modules share the application page. Settings owns the management connection and never hands it to a contributed view. A frontend failure can be retried in the affected window while the same package remains enabled and approved. Removing a plugin preserves saved canvas records and the original local files.
