---
description: "Any local directory as a tree in OpenAtelier canvas tabs, and the file tree service other plugins call."
kind: "package-reference"
---

# @openatelier/component-files

English | [中文](README.zh.md)

## Summary

This private plugin registers the `openatelier.files` component kind and provides `ctx.files`. A file tree tab shows one directory of this computer: its folders, its files and its search. The tree is DSH's file browser, drawn in the rows of the conversation tree.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## Use this package

Choose **File tree** in a new card or tab. It opens empty: its first row, **Choose a folder…**, opens the folder picker. Once chosen, the first row names the folder and changes it, and the pointer on it shows the full path. The magnifier opens the search of the whole folder.

A tab holds one folder and keeps it over a restart. Two tabs can show two folders, and a tab copied opens at the same one. Folders refresh as their files change. A card that leaves the drawn ring is destroyed together with its tree, which comes back with the same folders open, at the same place and with the same search.

A file pressed opens through [`ctx.editor`](../component-editor/README.md), which decides the card. The row of the file in front is marked while it is listed. Without that service files are greyed and everything else works.

### Open a file tree from a plugin

The types are in `@openatelier/component-files/client/contract`.

```ts ignore-check
const opened = await ctx.files.open({ directory: '/Users/me/project' })
if (opened.status === 'opened') {
  const release = ctx.files.subscribe(opened.tabId, () => {
    console.log(ctx.files.getSnapshot(opened.tabId)?.directory)
  })
  await ctx.files.setDirectory(opened.tabId, '/Users/me/other')
  release()
}
```

- `directory` is an absolute path. Without it the tab opens empty. Any other path is refused as `relative-directory`. A directory that does not exist still opens, and its tree says so.
- `cardId` names the open card, on the canvas shown, that takes the tab. Without it a new card opens beside the focused one. When the canvas takes no tab, the answer is `no-card`.
- `setDirectory` moves a tab whether or not its card is in sight. It answers `changed`, or refuses with `relative-directory`, `no-tab` or `not-saved`.
- A snapshot tells `tabId` and `directory`, which is undefined until one is chosen.
- `subscribe` calls its listener after each change of the snapshot, the tab's coming and going included, and not at once.

## Understand the implementation

`src/contract.ts` names the kind, the state of a tab and the service. The state holds the directory alone. `src/client/service.ts` is the service: it reads the canvas's record of a tab and writes it through `ctx.canvas.setState`. `src/client/lifetime.ts` holds how long a tab's tree is kept, one per tab through the canvas's `TabSessions`.

`src/client/view/FilesTab.tsx` draws the first row and gives it to the `files.browser` Factory of `@deepseek-ai/dsh-client-ui-sidebar-files`, which lists, watches, searches and draws the directory. The picker is the `directory.browser` Factory, which the conversation tree's **Add project** also uses. `ctx.editor` is found when it comes and let go when it goes.

## Model Experience

None, as the package only changes the browser presentation.

#### KV Cache effect

Prompt content and cache keys stay unchanged.

## Known Limitations and Deferred Work

- A snapshot does not tell whether the directory could be listed; the tree shows it.
- The folders open, the place and the search do not outlast the application.
- A file opened elsewhere is marked where its row is listed; folders are not opened to reach it.
- Rows have no context menu.
- Directories of other computers cannot be shown until cards can be on them.

### Dev Note

The package is private and is not published.
