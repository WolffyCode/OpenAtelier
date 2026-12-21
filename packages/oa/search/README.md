---
description: "Search panel of the OpenAtelier canvas: one tab per provider over the canvas shown."
kind: "package-reference"
---

# @openatelier/search

English | [中文](README.zh.md)

## Summary

This private browser plugin provides `ctx.search`: ⇧⌘F and the search button on the bars open one panel at the top centre of the window, with one tab per provider. The host matches, orders and paints what was typed; a provider only hands over what its tab holds on the canvas shown.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## Use this package

Inject `search` and call `ctx.search.register(provider)` with a `SearchProvider` from `./client/contract`. `candidates(scope)` gives everything the tab holds on the canvas `scope.canvasId`, most recent first, each item with the `keys` the host matches; `recent(scope)` lists what shows before anything is typed; `row(item)` gives the icon (an icon-table name), a kind-color stripe, key caps and the marks at the right, and any indented rows, which are matched and selected like rows of their own; `openTargets(item)` says which tabs already show it; `open(item, how)` opens it into one of them or a new card, returns a `SearchStep` the panel asks next (build one with `searchStep(title, provider)`), or returns `'stay'` when the item could not open and the panel stays as it is; `describeOpen` gives what ↩ does, the action's icon and its words, drawn at the right of the footer; `emptyHint(scope)` is the line shown while the tab holds nothing on that canvas. A tab with `fromPlugin` carries a small「Plugin」mark. `ctx.search.registerFind(componentId, find)` takes ⌘F while that component is the focused tab; without one, ⌘F does nothing.

## Understand the implementation

`SearchModel` keeps which tab shows, the text each tab was searched for and the selected row; the tab used last and each tab's text stay in `localStorage` under `openatelier.search.*`. Typed text matches through `@deepseek-ai/dsh-util-text-search`, and Chinese also matches by the first letters of every pinyin reading of each character (its `./pinyin`), so `cmm` finds 重命名. Rows rank by how well they match, then by the provider's order; the matched runs are painted. Tab and ⇧Tab turn tabs around the ends and keep the text; Esc steps back from a second step or closes; a press outside the panel closes it. The panel draws in the shell's overlay slot.

The package registers two tabs itself. The cards tab lists the open cards on the canvas shown under 「这张画布上 · 最近用过的在前」, the card focused last first: each says its kind, where it is from the view (`ctx.canvas.sightOf`) and how many tabs it has, and on the right whether it is current, running, replied or waiting for approval (`ctx.canvas.statusOf`); the tabs of a card that has several are indented under it, each saying whether it is the tab shown, not saved or running what (`ctx.canvas.unfinishedOf`). ↩ goes to the card or to the tab, and the kind's name, glyph and color come from `ctx.canvas.kindOf`. The commands tab lists every command `ctx.shortcuts.catalog` holds but the panel's own, with the icon it was registered with (`general/command` for one without) and its keys, and runs one through `ctx.shortcuts.run` as its menu item would; a command that cannot run keeps the panel open and says why in a toast, and the commands run from the panel come first next time (`openatelier.search.recent.commands`). `ctx.search.registerCommandStep(command, step)` makes a command ask one more thing in the panel instead of running: picked from the commands tab, its step opens with the command's name as the crumb, less the 「…」 that says it asks more, and ⌫ on an empty input goes back; a step may carry a faint heading over its rows and the row it opens on (`startsAt`). The package registers the canvas's two this way (`./client/canvas-steps.ts`): 「Switch canvas」 asks which canvas instead of opening the canvas list's own switcher, and 「Change canvas mode…」 lists the modes as `ctx.canvases.modeChoices` words them, each with what it does, under a line saying what the canvas is now, the current one marked 「✓ Now」, and switches with `setMode`, asking where the panel was. The conversations tab comes from `@openatelier/component-chat`.

↩ on a row open nowhere opens it in a new card beside the focused one. On a row open already, the「already open」chooser asks first, to the right of the panel: the places on the canvas shown, each with its glyph, its card and tab, where the card is from the view (`ctx.canvas.sightOf`) and whether it is in sight, off screen or not saved (`ctx.canvas.unfinishedOf`), then「Open in a new card」. The place gone to last is selected; 1–n go at once, ↑↓ move, ↩ goes, Esc returns to the search. A tab may give the chooser's head through `chooserCopy`.

## Model Experience

None, as the package only changes the browser presentation.

#### KV Cache effect

Prompt content and cache keys stay unchanged.

## Known Limitations and Deferred Work

- The cards tab marks only the current card; running, replied and waiting marks come with the card states.
- A tab searching file contents will add its own query later; providers now hand over candidates only.

### Dev Note

The package is private and is not published.
