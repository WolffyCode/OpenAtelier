---
description: "Infinite canvas, cards and the component contract of OpenAtelier."
kind: "package-reference"
---

# @openatelier/canvas

English | [中文](README.zh.md)

## Summary

This private plugin draws the canvas and its cards in the shell's stage and provides `ctx.canvas` and `ctx.canvases`. `./client/contract` is the component contract that component plugins write against, and `./types` holds the records shared with Host storage.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## Use this package

This package owns the browser service `ctx.canvas` for card placement, component registration and focus requests. Its public types live in `./client/contract`.

A component plugin merges its kind into `CanvasComponentStateMap`, registers a `CanvasComponentType` through `ctx.canvas.registerType`, and renders its body in `canvas.component.body` under its implementation key. The type names its `glyph` from the icon table of `@openatelier/ui-brand/client/icons` and its `color` from the palette of `@openatelier/ui-brand/client/palette`; the canvas draws both on its tabs and in the grid. Every new card, and every tab added to a card, is a grid tab (`openatelier.canvas/grid`, the canvas's own kind) listing each kind with a `start`, by `order` (1000 when not given), then by name in Chinese order; `inGrid: false` keeps a kind that only other tabs open out of it. Picking a kind turns the grid tab into it where it is, keeping the card's size and place, with the state `start` gives. While `start` or an `init` runs the tab shows the view the kind registers in `canvas.component.starting` (it takes the tab's keyboard requests, so what is typed meanwhile is kept); when it fails the tab stays as it is, says it could not be made and offers a retry. One content can be open in several cards: `open` with `inNewCard` opens another card even when the canvas already shows it, beside `near` or, with no card near, in the middle of the view over any card there, and `placesOf` says where a content is open, on every canvas but deleted ones. `ctx.canvas.kindOf(kind)` reads the name, glyph and kind color a kind is registered with now, `ctx.canvas.titleOf(componentId)` the title a tab shows, and `ctx.canvas.cardNameOf(cardId)` a card's name (the one the user gave it, else its first tab that is not a grid, "name and N tabs" with more, "Blank card N" with only grids) and the tab it comes from, as the search panel lists cards; `ctx.canvas.sightOf(cardId)` says which ninth of the view a card's middle is toward and whether it shows, and `ctx.canvas.unfinishedOf(componentId)` what a tab has not finished, for the search panel's「already open」chooser. Import the contract with `import type`; inject `canvas` for the service. A kind whose tabs can hold unfinished work (changes not written, a running process) reports it through `unfinished`, and the question before deleting a canvas lists it.

A tab's right-click menu has two parts, each under its heading: 「页签特有」 for the tab alone, with the kind's own items first, then renaming, copying and splitting the tab, then closing it or the others; and 「卡片公共」 for the whole card, the same on every tab: pin, card links, a new tab, maximize, reveal, and on a card of several tabs folding the strip and naming the card, then closing the card. A one-tab card's title opens the same tab menu; the header's blank opens 「卡片公共」 alone, and nothing else adds to it. A kind adds its items through `tabMenu(ref)`, a list of `CanvasTabMenuItem` or a promise of one (the chat kind asks DSH's Session menu); an item gives its label, an icon name, the command whose keys it shows, and `enabled()`, which answers true or the reason it is greyed, written on its right. A grid tab and a tab whose kind is gone show none. A folded strip (`tabStripCollapsed` on the card) keeps the tab shown and 「⌄ n」, whose last row folds or opens it; a card's own `name` stops following its tabs until it is cleared. Both are fields of the card record that windows write as patches, so one window folding while another renames keeps both.

It also owns `ctx.canvases`, the canvas list, with its types in `./client/canvases-contract`: the open canvases in order, the canvas this window shows, the recently deleted canvases, and the commands to switch, make, rename and recolor, move, delete and restore. The default canvas, made on first start, cannot be deleted; a deleted canvas keeps its cards and stays in the recently deleted canvases until it is restored to its place. A canvas's `color` is the name of one of the nine project colors of `@openatelier/ui-brand/client/palette` (`PROJECT_COLOR_NAMES`); draw it with `projectColorVar`. The canvas button at the start of the top row shows the canvas shown and opens the canvas menu under it, which lists the canvases and switches on a click; a click on the button and ⇧⌘J open the same menu, kept as `menu` (`via`, `page`, `selected`) and walked with `pickNext`, `pickPrevious`, `pick` and `confirmPick`. A row's 「⋯」 or a right click opens its menu: renaming and recoloring opens the naming card (`naming`), as 「新建画布…」 does for a new canvas; pointing at a color previews it, on the window too when it is the canvas shown, and deleting asks first. The menu's second page lists the recently deleted canvases; a click brings one back. ⇧⌘E makes a canvas at once and the button flashes for it, as it does for a restored one (`arrival`); ⇧⌘⌫ (⌥⇧⌘⌫ on the web, no default on Linux) asks before a delete (`removal`), through the shell's confirmation with what is still unfinished on the canvas, or, on the default canvas, a hint that it cannot be deleted. Switching fades the new canvas in over 160ms.

### Run the component contract test

Every component plugin runs `describeComponentContract(type, fixtures)` from [`tests/support/component-contract.client.ts`](tests/support/component-contract.client.ts) against its type, in a `*.client.spec.ts` file of its own package. It checks that states survive a storage round trip unchanged, that `identity` is stable across it, what `accepts` takes and declines, that closing a grid tab while the kind's `start` runs leaves no component and no card behind, and that persisted samples hold no `dsh-resource://` address or `blob:` URL. Import it by this relative path, from a test in `packages/oa/<package>/tests/`:

```ts ignore-check
import { describeComponentContract } from '../../canvas/tests/support/component-contract.client.ts'

describeComponentContract(chatType, {
  states: [{ session }, { session, parent }],
  accepted: [{ scene: 'openatelier.core/conversation', target: { target: { type: 'session', session } } }],
  declined: [{ scene: 'openatelier.core/conversation', target: { target: { type: 'other-kind', id } } }],
  persisted: statesReadBackFromStorage,
})
```

Do not add the helper to the package's `exports`: Typert treats every export outside `./client`, `./client/*` and `./remote` as Host surface, and the helper imports Vitest, which must stay out of the build.

What to give in `fixtures`:

- `states`: one sample for every shape of state the kind writes, with each optional field both present and absent.
- `accepted`: at least one request for every scene in the type's `accepts`.
- `declined`: requests the kind must refuse, such as target kinds it does not open; give at least one whenever `accepts` filters.
- `persisted`: component `state` fields read back from real storage (the `components` table of `openatelier_canvas` after a real run), not written by hand; include states that referred to files or attachments.

The helper registers the type on a fresh test canvas with no plugin context, so build the type's callbacks over fakes. When the type has `start`, the helper turns a grid tab into the kind and closes it before `start` answers; what the component itself releases then, such as a Session hold, is for the component's own tests.

## Understand the implementation

The Host half keeps canvases, cards and components in the `openatelier_canvas` domain and serves them through the `canvasStore` Remote (`ctx.canvasStore`), which only this plugin's browser half calls: `follow` streams `CanvasFollowFrame` values, `write` takes ordered `CanvasChange` values and answers with a `CanvasRevision`, and `ensureCanvas` returns a `CanvasId`, all exported from `./types`. Every frame carries the revision it was committed at, so a window merges its own writes with baselines and other windows' commits by order rather than by content; a window sends only what it changed or meant (the fields of a card it already shows, where a drag sends only the place and a resize only the sides it moved; a new state; a tab's name as the user renamed it, or none to give back its kind's name; closing a tab or a card), and the Host settles each against what is stored when the write's turn comes, by the same rules the window used to show the write at once. It refuses moving, raising or reselecting a closed card, closing a tab of a card that is not open, and a state for a tab that is gone; closing a card's last tab closes the card. A tab moves into another card, after its last tab or before one of them, and a card a move leaves empty is deleted, so merging a card into another (dropping it on that card's header) moves each of its tabs in one write that lands whole or not at all. A card written for a tab that did not land is taken back by a release the Host applies only while the card is still pending and empty, so a lost reply never closes a card that opened. Records are repaired on read, so one broken component does not hide its card or the others. Canvas changes say what the user meant too: a new canvas goes last, a move goes before another open canvas, a delete keeps the canvas's place for its restore, and the default canvas refuses a delete. The browser half mirrors the whole store, and `CanvasModel` runs every open, add and close through one queue per canvas, holding placeholders while a `start` or an `init` is pending. A type lists in `opens` the scenes its tabs open through links (the core scenes are code files, documents, images, web addresses, sub-agents and conversations; `./client/link-classes` says which scene an address is), each with `new` or `pin` as its rule out of the box. An open with `from` set to such a tab goes where the tab's rule for that scene says: a new card right of the source each time; the card of the tab's group, a new card right of the source the first time, which becomes the group's card in the same write (out of the box every scene a tab pins is in one group of that tab, and the linkage panel takes scenes out into groups of their own or joins scenes of other tabs); or a card the user picked. The same content is looked for in that card only. A tab stores only the rules the user changed, and takes them to another card; a group's card is the open card naming it, so a closed one counts as not wanted and the next open makes a new one, and a card merged away hands its groups on. A picked card that was closed opens the scene as pinned alone until the user acknowledges it. `alwaysNew` opens a new card this once. Links never leave the canvas. The canvas draws a line from a tab to each card it opens into only when asked: on the card's link button or the target's head, on a link in the tab (`pointLink`, which the open bridge calls for a pointed conversation link), with ⌥ held, while the card's linkage panel is open, and into the focused card; never while a card is maximized. A clicked line can be disconnected, which sends what went along it into a new card next time and leaves both cards. Each opened tab keeps the tab it was opened from (`openedFrom`); its linkage panel leads back there, bringing the source card to the middle and giving it the focus, after restoring a maximized card. Each window moves its own camera; a canvas record keeps the camera and focused card it was left with, written when the window switches away, hides, or its camera rests for a second, so another window, a restart and a restore come back to it. Camera moves the user asks for fly frame by frame: aiming at a card (⇧⌘2, the Sessions panel) puts it in the middle, on a straight screen line when it is near and zooming out to no less than 50% first when it is far; a card just opened is shown with the least move; key and menu zooms fly around the middle. From far away a card is drawn by the zoom: from 50% down to 30% it only shows, its content taking no input and the card moved from anywhere on it; below 30% as a summary face in screen pixels, the kind's color on top, its icon, its name and a line under it; below 15% as a block of the kind's color. A pinned or maximized card stays as it is, and a double click on a card seen from far away flies back to 100% with it in the middle. `KIND_MENU_ICON` is the menu icon key the canvas draws a kind's glyph under, in the kind's color; the icon's `value` names the kind. Only the cards within half a screen around the view are drawn, with the pinned and maximized ones, the focused card and the ones being renamed or dragged out of, and every card a camera flight passes; a card beyond that is destroyed and comes back as it was, since its tab, its draft, its scroll and whether it runs all live in the models. `view.visible` holds the cards with any of them in the viewport and `view.seen` the ones looked at: more than half in sight for a second, the window in front, not seen from summary-face far. A wheel, a pan or a key stops a flight where it is, and with reduced motion the camera jumps and the canvas fades in. A card an agent opens never moves the camera. Only the canvas this client showed last is kept on the device, in `localStorage`. Files dragged in from the system light only the card under the pointer, and only when the kind of the tab it shows says what letting them go does (`filesDropLabel`, written at the card's foot); the tab's content takes the drop, a drop on the card's head is handed to the middle of that content, and a drop on the empty canvas opens the `canvas-files` menu, from which `dropFiles` hands the files to the tab picked, as if dropped on it.

The plugin holds the Session focus: the command target follows the focused component. It also answers the right Sidebar's ⌘W and ⌘R first: ⌘W closes the focused tab and never falls through to closing the window. ⇧⌘Space, a double click on a header or the header's button maximizes a card over the canvas; which card is maximized is a view of one window and is never stored. Going to another card restores it first; the keyboard restores it only with ⇧⌘Space, never with Escape. ⇧⌘W closes the focused card, the maximized one first, as the header's close button does. A card can be pinned to the screen: it keeps its place there while the camera pans and zooms, moves and resizes on the screen, and leaves fitting, placement and snapping to the cards in the world; unpinned, it lands where it is seen, or at the nearest free spot when that covers another card. `tests/isolated/` holds four programs that compile the contract on its own, with two kinds in one package, with a target kind added from outside, and with two unrelated components together.

## Model Experience

None, as the package only changes the browser presentation.

#### KV Cache effect

Prompt content and cache keys stay unchanged.

## Known Limitations and Deferred Work

- A fixed full screen is not offered yet.
- Only the selected tab's body is mounted; other tabs mount when they are selected.
- No canvas tab binds refresh, so ⌘R is consumed without effect.

### Dev Note

The package is private and is not published.
