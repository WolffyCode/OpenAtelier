# OpenAtelier settings

Two built-in parts. `settingsCore` is public: it opens the settings, owns the layer over the window, the about page and quitting, and cannot be switched off or replaced. `settingsPlugin` is official: it draws the panel with the rows, the search and the page on the right.

A plugin adds a page with a `settings` contribution at `oa:app.settings` and a view of the same id. The view receives `page`, which names the page below that shows, covers the panel for a dialog and adds a footer. The fields of the contribution are those of OpenAtelier V2: `group`, `order`, `opensFirstChild`, `pages` with `isTab` and `isUnlisted`, and `rows` with the words a search finds them by. A page of a user plugin belongs to the components. A plugin replaces the whole panel with a view at `oa:settings.view`, which receives `settings`.

Without a panel the core shows every official plugin that failed with the button that brings it back, and the about page. Over a panel of the user it shows a strip that leads back to the official one and quits. When a page contributes nothing because its plugin did not start, its row stays and the page offers the repair.

Official plugins are always on. If a panel of the user draws nothing without throwing, use the strip over it, or run `oa plugins disable` with the id of that plugin.
