---
description: "Files of the computer shown in OpenAtelier canvas tabs, and the file service other plugins call."
kind: "package-reference"
---

# @openatelier/component-editor

English | [中文](README.zh.md)

## Summary

This private plugin registers the `openatelier.editor` component kind and provides `ctx.editor`. A file tab shows one file of this computer: code, Markdown, images, PDF, HTML, Office documents, tables and plain text. The drawing is DSH's document preview. A file tab comes into being through `ctx.editor.open` or a file link of a conversation; no grid, menu or **+** offers the kind.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## Use this package

Pick a file in a file tree, or in anything else that calls the service. The file becomes a new tab of the card with files used last, and a new card opens beside the focused one while the canvas shown has none. A file already open on that canvas is brought forward instead.

The tab follows its file: a change made elsewhere is drawn, and a file that is gone is said to be gone. A tab keeps its path, so it shows the same file after a restart. A card that leaves the drawn ring is destroyed together with its previews, and they come back where the reader was.

### Open a file from a plugin

The types are in `@openatelier/component-editor/client/contract`. A plugin that can do without files asks for the service with `ctx.get('editor')`.

```ts ignore-check
const opened = await ctx.editor.open({ path: '/Users/me/project/src/main.ts', line: 42 })
if (opened.status !== 'rejected') {
  const release = ctx.editor.subscribe(opened.tabId, () => {
    const file = ctx.editor.getSnapshot(opened.tabId)
    console.log(file?.title, file?.status, file?.failure?.reason)
  })
  // …
  release()
}
```

- `path` is the file's absolute path. Repeated separators, `.` and `..` are settled first, so two spellings of one path are one file. Any other path is refused as `relative-path`. A file that does not exist still opens, and its tab says so.
- `line` counts from 1, and a file already open goes to it. Anything but a whole number from 1 is refused as `invalid-line`.
- `cardId` names the open card, on the canvas shown, that takes a file not open yet. When the canvas takes no tab, the answer is `no-card`.
- `inNewCard` puts a file not open yet in a new card beside the focused one instead. `cardId` wins over it.
- `goTo(tabId, line)` takes a file tab that is already there to a line, counted from 1. It is for a tab the canvas placed without `open`; a tab that is gone or a wrong line changes nothing.
- A conversation's `openatelier.chat/code`, `openatelier.chat/document` and `openatelier.chat/image` links open in a file tab when their address holds an absolute path.
- The answer's `status` is `opened` for a new tab and `revealed` for one that already showed the file.
- A snapshot tells `tabId`, `path`, `title`, `type`, `status` (`loading`, `ready` or `failed`) and, when it failed, `failure`, whose `reason` is `missing`, `not-a-file` or `unavailable`.
- `subscribe` calls its listener after each change of the snapshot, the tab's coming and going included, and not at once.
- `current` is the file in front in the card with files used last. The file tree marks its row by it.

Each ability files get later, saving first, arrives as a new method of the service, so that what callers use now keeps its meaning.

## Understand the implementation

`src/contract.ts` names the kind, the state of a file tab and the service. `src/client/service.ts` is the service. `src/client/file-cards.ts` ranks the cards with files by use. `src/client/sessions.ts` is the model of one tab: it watches the file and holds the line asked for and the lifetime the preview keeps its reading position by. The canvas's `TabSessions` keeps one per tab for as long as the tab exists, drawn or not.

`src/client/view/` draws the `document.preview` Factory of `@deepseek-ai/dsh-client-ui-sidebar-documentpreview` and answers its questions about the tab. A file of the canvas belongs to no conversation: its address names the home directory as its owner, and its path is absolute.

## Model Experience

None, as the package only changes the browser presentation.

#### KV Cache effect

Prompt content and cache keys stay unchanged.

## Known Limitations and Deferred Work

- Files are shown and not edited.
- Symbolic links are not followed: a file and a link to it open two tabs.
- Files of other computers cannot be shown until cards can be on them.
- The line asked for and the reading position do not outlast the application.
- A path in a conversation does not open here yet. `@openatelier/dsh-open-bridge` is unchanged.

### Dev Note

The package is private and is not published.
