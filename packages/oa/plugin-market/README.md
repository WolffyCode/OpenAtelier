---
description: "Finds, installs and updates the interface plugins of OpenAtelier, and fills their pages of the settings."
kind: "package-reference"
---

# @openatelier/plugin-market

English | [中文](README.zh.md)

## Summary

This private plugin lets a user find, install, update, turn off and remove interface plugins. Its Host half reads the plugin lists, checks packages and changes the profile through DSH's plugin manager; its browser half fills the two pages under Interface plugins in the settings.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="use-this-package"></a>
## Use this package

| Option | Meaning |
|---|---|
| `officialListUrl` | OpenAtelier's own list. Its signature is fetched from the same address with `.sig` |
| `officialKeys` | The Ed25519 public keys that sign it, 32 bytes each in base64. With none, nothing counts as official |
| `checkIntervalMs`, `freshMs` | How often newer versions are looked for, and how old a list may be when a page opens |
| `stallTimeoutMs` | How long nothing may arrive before a download is given up |

A plugin is an npm package with a bundle patch and an `openatelier` field in its `package.json`:

| Field | Meaning |
|---|---|
| `api` | The range of the plugin interface it works with; the current version is `PLUGIN_API_VERSION` in `src/host/api-version.ts` |
| `title`, `description`, `adds`, `keeps` | Words for the user: one text, or one per language with `en` |
| `category` | `cards`, `chat`, `languages`, `files` or `themes` |
| `icon` | `glyph`, a name of the icon table or an SVG file of the package drawn with paths on a 24 grid, and `color`, a name of the palette |
| `author`, `isDesktopOnly`, `needsApp` | Who made it, whether it needs the desktop application, and the first application version it works with |
| `settingsPage` | The id of the page it registers in the settings |

A plugin's Host half keeps its data in the folder `ctx.oaPluginMarket.dataFolder(id)` gives. The folder outlives updates, and goes to the trash with the plugin only when the user says so.

A list is a JSON file with `format`, `sequence`, `name` and `plugins`; `src/host/list-file.ts` defines its entries. `sequence` rises with every edition.

<a id="understand-the-implementation"></a>
## Understand the implementation

| Place | Job |
|---|---|
| `src/host/lists.ts`, `list-feed.ts` | Fetch and check the lists, and keep the last good one of each on disk |
| `src/host/package-file.ts`, `manifest.ts` | Read a package without unpacking it to disk or running it |
| `src/host/installer.ts` | Changes the profile, one change at a time; puts the version from before back when a newer one fails |
| `src/host/folder-watch.ts` | Starts a plugin that is being made again when its folder changes |
| `src/host/jobs.ts` | The queue all windows see |
| `src/host/market.ts` | Joins these into the one state every window follows |
| `src/client/market-model.ts` | The state of the pages in one window |
| `src/client/system-plugins.ts` | The plugins that come with the application, listed by hand |

Installing a plugin runs its code, so trust never rests on what a package or a list says about itself. A plugin is official only when a trusted key signed the list that names its checksum, or the package itself. A downloaded package must have the size, checksum, name and version of its entry. A package from elsewhere that bears the name of an official plugin is refused. Install scripts run only after the user has seen them.

A plugin whose Host half fails to start is turned off with the reason kept. The browser reports a plugin whose browser half fails after one more try, and the Host turns it off as well. After the application starts, plugins made for another version of the plugin interface are turned off.

Everything is kept under `$OA_DATA_ROOT/oa/ui-plugins`: the records, the lists, the packages in use, the preview pictures and the plugins' own folders.

<a id="model-experience"></a>
## Model Experience

None, as the package only installs interface plugins and draws their pages.

#### KV Cache effect

Prompt content and cache keys stay unchanged.

<a id="known-limitations-and-deferred-work"></a>
## Known Limitations and Deferred Work

- OpenAtelier's list is not published and has no key yet, so the market says that there is no list, and every plugin counts as personal.
- A plugin made for another version of the plugin interface is turned off after the application has started, not before.
- A change that needs a restart is named, but the page offers no button for it.
- The card of a plugin that is turned off or removed shows the id of its kind in place of its name.
- The browser card and the chat components are parts of the application and are not listed as plugins.

<a id="dev-note"></a>
### Dev Note

The package is private and is not published. Tests keep removed data in `$OA_DATA_ROOT/oa/ui-plugins/trash`, never in the user's trash.
