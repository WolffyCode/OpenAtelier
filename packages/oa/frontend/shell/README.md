# OpenAtelier application shell

The browser mounts one shell for an authenticated instance and workspace. Each board retains its camera, cards, tabs and four edge bars. Closing a view never cancels a conversation. The shell wires keyboard commands, menus, notices and history search to the active canvas and hosts the conversation component through explicit lifecycle functions.

The shell joins the shared records with this window's view. User actions submit field edits. A push redraws the canvas without sending another edit. Each window retains its own focus, camera, stacking order, visible tabs and scroll positions. The client retries an unconfirmed batch with its original page ID and sequence. A rejected batch rolls back, while a failed disk write waits for a retry.

Taking one tab from a recently closed card drops the old entry and adds it to the destination with the same ID and state in one batch. This explicit recovery preserves the draft and lets a running terminal reconnect by ID.

Geometry and styling come from OpenAtelier V2 shell, canvas, search and notification surfaces. The in-memory index and Chinese initial matcher have no runtime framework dependencies. See NOTICE for origin and license details.

## Settings

The shell opens the settings through the `oa:settings.open` action and contributes the page of the canvases to them. It knows neither who draws the panel nor which other pages there are.
