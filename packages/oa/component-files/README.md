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

Choose **File tree** in a new card or tab. It opens empty: **Choose a folder…** in the middle opens the folder picker, and the five folders opened last are listed below it, each with where it is and when it was opened; a folder dragged onto the page opens too. Once chosen, the first row is that folder: a click opens and closes it, the pointer on it shows the full path, and it stays at the top as the tree scrolls; nothing in it is read while it is closed. **Change Folder** at its end lists the folders opened last and **Choose Another Folder…**, or opens the picker at once when there is no other to go back to; the magnifier opens the search of the whole folder.

A tab holds one folder and keeps it over a restart, with the folders open in it, whether its own row is closed, and the place. Two tabs can show two folders, and a tab copied opens at the same one. Folders refresh as their files change. A card that leaves the drawn ring is destroyed together with its tree, which comes back with the same folders open, at the same place and with the same search.

The context menu depends on where it opens. On files and folders it opens them, opens them in a new card, copies their paths, relative paths or names, and shows them in the file manager; with several selected it is for all of them. A command is for rows that are drawn, never for something selected that went out of sight. Beside the rows and on the first row it is the folder's own; the first row cannot be renamed, cut, dragged or thrown away, and selecting everything or a range leaves it out. That menu has find, collapse all, refresh, the order under **Sort By**, and what is shown under **View Options**. The tab's menu has these too. The same rows have keys while the tab is focused: ⌘F finds, ⌥⌘C and ⌥⇧⌘C copy the path and the relative path, ⌥⌘R (⌥⇧⌘R on the web) shows in the file manager, and ⌘O changes the folder. Opening more than ten files at once asks first. The choices belong to the tab; hidden files and what a search leaves out belong to the folder, so tabs on the same folder change together. **Get Info** tells of an item in a small card, and counts a folder when asked to; a count that broke off says so.

A file pressed opens through [`ctx.editor`](../component-editor/README.md), which decides the card. Opened with Space, a file leaves the keyboard in the tree. The row of the file in front is marked while it is listed. Without that service files are greyed and everything else works.

Files change in the tree too. A new file (⌘N, ⌥⌘N on the web) or folder (⌥⌘N) is named in its own row, and the name may go through folders, as in `a/b/c.ts`; Return gives an entry another name; ⌘X, ⌘C, ⌘V and ⌥⌘V (**Move Here**) work between all the trees of the window; **Duplicate** is in the context menu; ⌘⌫ moves to the Trash, and nothing is deleted outright. When a name is taken, a question over that tree offers to keep both, replace (what is there goes to the Trash), skip or stop; two folders can also be merged, which brings their items together, asks again for each taken name, and moves a folder left empty to the Trash. An answer for the rest does for its own kind alone, files over files or folders over folders; a file and a folder of one name are asked about each time, with which takes the place of which. The question comes before anything is copied. ⌘Z and ⇧⌘Z take back and redo the tab's last 50 steps, which do not outlast the application. What was changed or replaced since is left alone, and the tree says why. A copy that takes longer than 0.3 seconds shows how far it is and can be stopped, which leaves no half-made file.

Dragging within a tree and between trees moves, and copies with ⌥ held; the words beside the pointer say what letting go does, or why it does nothing. A closed folder opens after 0.7 seconds, the tree scrolls near its edges, and Escape cancels. In the desktop application files can be dragged in from the Finder, which copies them, and out to it, and files copied in either can be pasted in the other; a browser does not tell where another program's files are, and the tree says so. With a picture alone on the clipboard, ⌘V saves it as `Screenshot date time.png` and asks for its name at once.

**Color** in a folder's menu has seven colors, drawn as a bar before its row and on the line of what is in it; they follow the folder when it is renamed or moved. **Expand All**, or ⌥ with a click on a folder, opens everything in it, stops at 1,000 rows or on Escape and says so, and leaves links, `node_modules` and what Git ignores closed; in an ignored folder it opens what is there. **Open With** in a file's menu lists the computer's applications for it.

**Find** (⌘F, or the magnifier) looks through the whole folder by name. Letters may be a run of the name, the beginnings of its words (`fpm` for `FilePickerMenu`), or the pinyin first letters of Chinese; pieces apart by spaces must all be there. The tree is left with what was found and the folders it is in, which scroll with it. Return opens a file. Escape ends it at the item chosen, or where the tree was. Once something found is moved to the Trash the search runs again, and the next thing found is selected, never the folder it was in. The `…` below the field opens **Files to exclude**: names and relative paths apart by commas, in which `*` and `**` have their meaning, and `/dist` is only the one right in the folder. The cogwheel in it is on at first and leaves out what `.gitignore` names and `node_modules`. Both hold for the search alone, and a `…` in color says that something is excluded while the field is put away. Version control's own folders, `.DS_Store` and `Thumbs.db` are neither listed nor searched. Letters typed on the tree itself go to the next row that has them.

In a Git repository names are colored by how they differ from the last commit, with a letter beside them: M changed, U not in Git, A staged as new, R renamed, ! in conflict. A folder has the color of the weightiest in it, and a dot while it is closed. What is ignored is fainter, and can be hidden. **Nest Files** lists tests, styles and lock files under the file they go with. While they are put away, cutting, copying, duplicating, dragging and moving that file to the Trash take them along, and the menu says how many items that is; while they are shown, each is for itself.

The tree goes to the file you switch to, when that is in its directory: it opens the folders on the way, selects the file and scrolls to it. The keyboard and the canvas stay where they are. A tree and a file that were opened from different tabs, as from two conversations, leave each other alone, and so does a tree that is being searched or in which a name is being written. **Always Select Opened File** under **View Options** turns it off. **Reveal in File Tree** in the menu of a file's tab does it once: in the nearest tree that has the file, or in a new one beside of the folder it is in. **Open in Terminal** opens a terminal in the folder, in the folder the file is in, or, beside the rows, in the tree's directory; without [terminals](../component-terminal/README.md) it is not offered. **Add to chat** puts what is selected into the input of the conversation on the canvas as references, unsent; with several conversations, or none, it asks which.

What is dragged from a tree over another card goes into what that card shows, and the card says so at its foot: a card of files opens it (folders are not taken), a conversation gets it as references in its input, and a terminal gets its quoted path at the prompt, not submitted. While a program runs in the terminal nothing is written, and a line says so.

**Settings › File Tree** says what every tree shows until something else is chosen in its own menu, and the nesting rules.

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
- `locate({ path, from })` brings forward the tree that has the entry and selects it there; without one it opens a tree of the folder the entry is in. `from` is the tab it is asked for from: a tree that goes with it is taken first, and a new one opens beside its card. It answers `revealed` or `opened`, or refuses with `relative-path` or `no-card`.
- A conversation's `openatelier.chat/folder` link opens a tree with that directory as its root; a path that is not absolute is not taken.
- `setDirectory` moves a tab whether or not its card is in sight. It answers `changed`, or refuses with `relative-directory`, `no-tab` or `not-saved`.
- A snapshot tells `tabId` and `directory`, which is undefined until one is chosen.
- `subscribe` calls its listener after each change of the snapshot, the tab's coming and going included, and not at once.

## Understand the implementation

`src/contract.ts` names the kind, the state of a tab and the service. The state holds the directory, the view options that differ from the defaults, the open folders (at most 500), whether the directory itself is closed, and the scroll position. `src/client/service.ts` is the service: it reads the canvas's record of a tab and writes it through `ctx.canvas.setState`. `src/client/lifetime.ts` holds how long a tab's tree is kept, one per tab through the canvas's `TabSessions`. `src/client/links.ts` says which trees go with which tabs. `src/client/trees.ts` joins a tab's record and its drawn tree for the menus, whose rows `src/client/menu.ts` lists; the keys in `src/client/commands.ts` run the same rows.

`src/client/view/FilesTab.tsx` draws the `files.browser` Factory of `@deepseek-ai/dsh-client-ui-sidebar-files`, which lists, watches, searches and draws the directory from its own row on. The two buttons at the end of that row, and the first row where there is no tree, are in `src/client/view/RootRow.tsx`. The directory is asked for with `ctx.filePicker`, the application's one dialog for files and folders. It and `ctx.editor` are found when they come and let go when they go.

`src/client/tree-editing.ts` is what a tab does to files: naming, the questions of a paste, the progress and undoing, one thing at a time. How items go into a folder one by one, with the questions and the merging, is `src/client/carrying.ts`. It asks the Host half through `src/client/disk.ts`, and `src/client/history.ts` keeps each step.

What letting go of a drag does is decided in `src/client/dragging.ts`; its events and drawing are in `src/client/view/dropping.tsx`. Over the other cards it is `src/client/card-drops.ts`, which hears of a drag before the canvas does. A drag handed to the system comes back into the window like any other program's, and the page is not told whether it ended outside; so once it has left, the words only say where things would go, and what is let go is moved only when its files are the ones that were dragged out. The three things only the desktop application offers, where a file is, dragging out and pasting for a menu, are reached through `src/client/host-files.ts` alone; a paste is the browser's `paste` event, and the computer's clipboard is never read. Folder colors and the directories opened last are in the browser's storage (`src/client/kept.ts`).

The Host half is the service `ctx.fileChanges` (`src/index.ts`) with seven Remote endpoints, `create`, `transfer`, `trash`, `restore`, `contents`, `writePicture` and `offer`, apart from `workspaceFiles`, which only reads. A shared Session reaches none of them. Every request names the tree's directory and the way down from it. A way with `..`, or through a link out of that directory, is refused; a link is changed itself, never what it leads to.

- Nothing is written over: a taken name fails, unless the request says to replace, and then what is there goes to the Trash first.
- A copy is put together in `.openatelier-copying` in the folder it goes to and then put in its place; trees do not list that folder. What was cut off there is taken away by the next copy into the same folder. A move to another disk copies first and deletes the original after.
- On macOS the system's `cp` copies, so the Finder's tags and comments are kept and disks that can share the data do.
- The home folder, its `Library` and `.ssh`, the application itself, its data and whatever holds one of these can be neither moved nor thrown away. They are told by their numbers on the disk, so another spelling of the name does not help.
- Each change answers with a mark, which undoing sends back: another item, or one changed since, stops it with `file-change/changed-since`. Only the Host knows where an item is in the Trash; the browser holds a receipt.

The setting `trashFolder` puts a folder in place of the computer's trash, and `clipboardName` a clipboard of that name in place of everybody's, both for tests. Under the test runner, or with the application's data among the system's temporary files, nothing can be thrown away or put on a clipboard without them.

The service `ctx.fileFacts` (`src/file-facts.ts`) tells of files: `describe` of one item, `measure` of a folder's size, and `followGit`, a stream of the Git states below a directory (`src/host/git-states.ts`). Git goes through the whole directory at first, when the repository itself or a `.gitignore` changed, and at the latest after 30 seconds, as the system can lose changes; a changed file has it look at that path alone, and what changes in an ignored folder at nothing. Git rests at least a second between two looks, and at least 30 seconds after it failed or took too long. A folder may come from anywhere, so nothing its repository names is run (`src/host/git-asking.ts`): its filters, its file monitor and its hooks are switched off, those of the user's own configuration stay, no missing object is fetched, and a folder that only looks like a repository is taken for none. A shared Session reaches none of these endpoints either. In the browser `src/client/git-view.ts` keeps the states and `src/client/row-looks.ts` turns them into colors and words; `src/client/nesting.ts` reads the nesting rules. What is chosen for every tree is in `src/client/kept.ts`, and its page in `src/client/view/FilesSettings.tsx`.

## Model Experience

None, as the package only changes the browser presentation.

#### KV Cache effect

Prompt content and cache keys stay unchanged.

## Known Limitations and Deferred Work

- A snapshot does not tell whether the directory could be listed; the tree shows it.
- Tabs on the same folder each follow Git on their own.
- The search and the selected rows do not outlast the application.
- A file opened elsewhere is marked where its row is listed; folders are not opened to reach it.
- The Host trusts the directory the browser names: any plugin of the window can change whatever is outside the protected folders of this computer.
- When another program puts a link in place of a folder on the way between the check and the change, the change follows it; the system gives Node no way to work from a folder it holds.
- Copies made outside macOS lose extended attributes, and only the trash of macOS can be used.
- Files dragged out are handed to the system by the paths the page gives; only that they are there is checked.
- When a file was dragged to the Finder, and the same original is dragged back from there before the pointer returns to this window, it is moved instead of copied if this window had no focus to lose: the Finder did not come to the front, this window was not in front to begin with (dragged out from behind with ⌘), or the keyboard was in a page embedded in it. That can be undone.
- Names that differ only in case count as taken in the browser, on a disk that tells them apart too.
- Directories of other computers cannot be shown until cards can be on them.

### Dev Note

The package is private and is not published.
