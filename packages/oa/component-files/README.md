---
description: "Any local directory as a tree in OpenAtelier canvas tabs, and the file tree service other plugins call."
kind: "package-reference"
---

# @openatelier/component-files

English | [中文](README.zh.md)

## Summary

This private plugin registers the `openatelier.files` component kind and provides `ctx.files`. A file tree tab shows one directory of this computer: its folders, its files and its search. The tree is DSH's file browser. Entries are made, renamed, moved, copied and moved to the Trash in it, and each step can be taken back.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## Use this package

Choose **File tree** in a new card or tab. It opens empty: its first row, **Choose a folder…**, opens the folder picker. Once chosen, the first row names the folder and changes it, and the pointer on it shows the full path. The magnifier opens the search of the whole folder.

A tab holds one folder and keeps it over a restart, with the folders open in it and the place. Two tabs can show two folders, and a tab copied opens at the same one. Folders refresh as their files change. A card that leaves the drawn ring is destroyed together with its tree, which comes back with the same folders open, at the same place and with the same search.

The context menu depends on where it opens. On files and folders it opens them, opens them in a new card, copies their paths, relative paths or names, and shows them in the file manager; with several selected it is for all of them. Beside the rows and on the first row it is the folder's own: find, collapse all, refresh, the order under **Sort By**, and hidden files and compact folders under **View Options**. The tab's menu has these too. The same rows have keys while the tab is focused: ⌘F finds, ⌥⌘C and ⌥⇧⌘C copy the path and the relative path, ⌥⌘R (⌥⇧⌘R on the web) shows in the file manager, and ⌘O changes the folder. Opening more than ten files at once asks first. Version control's own directories, `.DS_Store` and `Thumbs.db` are not listed. The order and compact folders belong to the tab; hidden files belong to the folder, so tabs on the same folder change together.

A file pressed opens through [`ctx.editor`](../component-editor/README.md), which decides the card. Opened with Space, a file leaves the keyboard in the tree. The row of the file in front is marked while it is listed. Without that service files are greyed and everything else works.

Files change in the tree too. A new file (⌘N, ⌥⌘N on the web) or folder (⌥⌘N) is named in its own row, and the name may go through folders, as in `a/b/c.ts`; Return gives an entry another name; ⌘X, ⌘C, ⌘V and ⌥⌘V (**Move Here**) work between all the trees of the window; **Duplicate** is in the context menu; ⌘⌫ moves to the Trash, and nothing is deleted outright. When a name is taken, a question over that tree offers to keep both, replace (what is there goes to the Trash), skip or stop. ⌘Z and ⇧⌘Z take back and redo the tab's last 50 steps, which do not outlast the application. What was changed or replaced since is left alone, and the tree says why. A copy that takes longer than 0.3 seconds shows how far it is and can be stopped, which leaves no half-made file.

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

`src/contract.ts` names the kind, the state of a tab and the service. The state holds the directory, the view options that differ from the defaults, the open folders (at most 500) and the scroll position. `src/client/service.ts` is the service: it reads the canvas's record of a tab and writes it through `ctx.canvas.setState`. `src/client/lifetime.ts` holds how long a tab's tree is kept, one per tab through the canvas's `TabSessions`. `src/client/trees.ts` joins a tab's record and its drawn tree for the menus, whose rows `src/client/menu.ts` lists; the keys in `src/client/commands.ts` run the same rows.

`src/client/view/FilesTab.tsx` draws the first row and gives it to the `files.browser` Factory of `@deepseek-ai/dsh-client-ui-sidebar-files`, which lists, watches, searches and draws the directory. The picker is the `directory.browser` Factory, which the conversation tree's **Add project** also uses. `ctx.editor` is found when it comes and let go when it goes.

`src/client/tree-editing.ts` is what a tab does to files: naming, the questions of a paste, the progress and undoing, one thing at a time. It asks the Host half through `src/client/disk.ts`, and `src/client/history.ts` keeps each step.

The Host half is the service `ctx.fileChanges` (`src/index.ts`) with four Remote endpoints, `create`, `transfer`, `trash` and `restore`, apart from `workspaceFiles`, which only reads. A shared Session reaches none of them. Every request names the tree's directory and the way down from it. A way with `..`, or through a link out of that directory, is refused; a link is changed itself, never what it leads to.

- Nothing is written over: a taken name fails, unless the request says to replace, and then what is there goes to the Trash first.
- A copy is put together in `.openatelier-copying` in the folder it goes to and then put in its place; trees do not list that folder. What was cut off there is taken away by the next copy into the same folder. A move to another disk copies first and deletes the original after.
- On macOS the system's `cp` copies, so the Finder's tags and comments are kept and disks that can share the data do.
- The home folder, its `Library` and `.ssh`, the application itself, its data and whatever holds one of these can be neither moved nor thrown away. They are told by their numbers on the disk, so another spelling of the name does not help.
- Each change answers with a mark, which undoing sends back: another item, or one changed since, stops it with `file-change/changed-since`. Only the Host knows where an item is in the Trash; the browser holds a receipt.

The setting `trashFolder` puts a folder in place of the computer's trash, for tests. Under the test runner nothing can be thrown away without it.

## Model Experience

None, as the package only changes the browser presentation.

#### KV Cache effect

Prompt content and cache keys stay unchanged.

## Known Limitations and Deferred Work

- A snapshot does not tell whether the directory could be listed; the tree shows it.
- The search and the selected rows do not outlast the application.
- A file opened elsewhere is marked where its row is listed; folders are not opened to reach it.
- The Host trusts the directory the browser names: any plugin of the window can change whatever is outside the protected folders of this computer.
- When another program puts a link in place of a folder on the way between the check and the change, the change follows it; the system gives Node no way to work from a folder it holds.
- Copies made outside macOS lose extended attributes, and only the trash of macOS can be used.
- Names that differ only in case count as taken in the browser, on a disk that tells them apart too.
- Directories of other computers cannot be shown until cards can be on them.

### Dev Note

The package is private and is not published.
