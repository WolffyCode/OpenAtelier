---
description: "The one dialog of OpenAtelier for choosing files and folders: ctx.filePicker."
kind: "package-reference"
---

# @openatelier/file-picker

English | [中文](README.zh.md)

## Summary

This private plugin provides `ctx.filePicker`. `pick(options)` opens the application's own dialog over the files of the computer the Host runs on, in a browser and on the desktop alike, and answers with absolute paths. Every place of the application that asks for a file or a folder asks here; no system dialog and no file input is opened.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## Use this package

Take the service as optional, because the plugin loads on its own, and offer the action only while it is there:

```ts client
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@openatelier/file-picker/client/contract'

export function apply(ctx: Context): void {
  ctx.inject(['filePicker'], (scope) => {
    void scope.filePicker.pick({ mode: 'directory', title: 'Choose a folder', confirmLabel: 'Open', rememberKey: 'example' })
      .then((picked) => { if (picked !== undefined) console.info(picked.paths) })
  })
}
```

`mode` is `directory` (one folder), `file` or `files`. `title`, `subtitle` and `confirmLabel` are the caller's words, already localized. The dialog begins where the last pick with the same `rememberKey` was confirmed, else in `startPath`, else in the home folder. `filters` offers types of files; "All files" is always there. `disabled` lists items that cannot be picked, each with a short reason behind its name. The answer has the paths and, for files, `files`: each tells its `size()` and gives its content with `read()`, links followed, so a caller checks a limit before anything is read. The answer is undefined when the user cancels, when the optional signal aborts, and when another call replaces the dialog. The types are in `./client/contract`.

`component-files` cannot wait for this service in its own `inject`: the picker needs the Host half that `component-files` mounts.

## Understand the implementation

`Picker` (`src/client/model/picker.ts`) is one open dialog without its drawing: `state` holds everything that is drawn, and each command is a method. `PickerDialog` draws the state, and only the rows and tiles in sight (`model/drawn-range.ts`), so the size of a folder does not matter. `FilePicking` opens one picker at a time.

Listings come from `workspaceFiles.list` a page at a time, and changes (new folder, rename, copy, move, trash) from `fileChanges`. The package's Host half, `ctx.filePlaces`, tells the rest: the Finder's favorites, disks and tags on a Mac and the usual folders elsewhere, the items with a tag, folders of the home folder by name, which items the application may not read, and the file a picked path leads to. Its endpoints belong to the owner: a reader of a shared Session is refused.

The dialog registers its keys with `ctx.shortcuts.registerModalKeys`, so they go before the application's commands while it is open. They follow the Finder, except for a new folder, which is ⌥⌘N because a browser keeps ⇧⌘N. Escape goes back one step at a time: a name being written, the search, several selected items, then the dialog.

`localStorage` keeps how folders are shown, the last folder of each `rememberKey` and the five folders picked last, under `openatelier.file-picker.*`. Items cut or copied in the dialog stay in the window; the computer's clipboard is written only by "Copy path".

## Model Experience

None, as the package only changes the browser presentation.

#### KV Cache effect

Prompt content and cache keys stay unchanged.

## Known Limitations and Deferred Work

- Only the Host the window is connected to can be picked from; `hostId` names it, and any other is refused.
- What `localStorage` keeps belongs to one browser; the desktop application and a browser remember separately.
- Folders elsewhere are found by name in the home folder only, up to nine levels deep.

### Dev Note

The package is private and is not published.
