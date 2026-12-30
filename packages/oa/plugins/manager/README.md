# OpenAtelier interface plugins

The settings page that lists and installs plugins, and switches those of the user. It is an official plugin of its own.

Open Settings → Interface plugins. Installed shows the official plugins, which are always on, and the authorized user plugins. Marketplace reads the local plugin directory and installed catalog. Refresh rescans that directory. There is no network store.

Add accepts either a selection containing `manifest.json` and its declared modules, or the folder containing them. The browser reads only those root files. The backend service inspects the in-memory snapshot. The confirmation dialog presents the source, version, digest and requested permissions. A catalog change invalidates that confirmation. Installation requires a separate user action and leaves the plugin disabled. Editing a source file does not change an installed snapshot.

Enable only trusted code. Frontend modules share the application page. The page that puts the application together hands the management connection to this plugin and to the core of the settings only. Who can manage plugins can grant itself every permission, so no contributed view receives it. A frontend failure can be retried in the affected window while the same package remains enabled and approved. Removing a plugin preserves saved canvas records and the original local files.
