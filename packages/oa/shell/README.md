---
description: "Window shell of the OpenAtelier canvas."
kind: "package-reference"
---

# @openatelier/shell

English | [中文](README.zh.md)

## Summary

This private browser plugin occupies `root`, declares the stage, and draws the four bars along the window's edges. `./client/contract` holds the slot names, the ids of the built-in bar buttons and the bar edges; `./client/command-keys` builds the default keys of every OpenAtelier command (⌘ + a key, with ⌥ added on the web; ⇧⌘ + a key, the same everywhere).

`./client/boot` is the boot screen the web entry draws before any plugin runs: the bars of the canvas the window showed last, every button grey, and the page waiting for the backend in the middle of a graphite canvas.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## Use this package

Register the canvas in `oa.shell.stage` and its button in `oa.shell.bar.canvas`, fixed at the start of the top row. Register a bar button in `oa.shell.bar.button` under its id: the built-in buttons use `BAR_BUTTON_IDS` and the layout the software comes with places them: settings and notifications on the right bar, the zoom on the bottom bar, sessions, search, minimap and card kinds on none; a button under any other id stays off the bars until the user puts it on one. Give it a `label`: the bar editor lists it under that name. Whether a button is the software's or a plugin of the user's, the shell tells from the package that registered it; the button does not say so itself. The buttons the canvas registers for card kinds carry `cardKind`, with the package that has the kind and its place in the grid. Each button receives the `edge` of its bar, and `towardCanvas(edge)` gives the side its tooltip and what it opens go to. A bar carries `data-oa-bar` with its edge, so a panel can place itself against the bar its button is on. Inject `barButtons` and `describe({ id, icon, command, press })` the button too: when its bar is too short, the shell folds it into the bar's 「⋯」 and lists it there with that icon and the keys of `command`, and a pick calls `press(anchor)` with the 「⋯」 as the anchor; the bar editor shows the same icon. A button opening a menu places it with `barMenuPoint(anchor)`: from the bar into the canvas, lined up with the button; a point with `align: 'end'` for a button in the right segment or on the right bar, so the menu ends there.

Inject `barInsets` (`HostObservable<BarInsets>`) for the pixels each edge's bar takes, `{ top, right, bottom, left }`: the top row always, a side or the bottom bar while it has buttons; with the bars hidden only the top row. The canvas frames what it shows inside the rest. Its `clip` is where cards under the bars are cut off, 4 past the inner edge of each bar's buttons: 38 down from the top, 40 in from a side, the bottom bar's top edge, 0 without a bar; a bounded canvas's card area ends there too. The frame's own `--oa-bar-top`, `--oa-bar-right`, `--oa-bar-bottom` and `--oa-bar-left`, and `--oa-clip-top` and so on, come from the same model. Inject `barVisibility` (`HostObservable<BarVisibility>`, `{ isHidden }`) for whether the bars are hidden: what lies over the canvas changes when it does (the canvas reads what covers it again while a card is dragged). Inject `barsAside` (`BarsAsideService`) while something fills the whole window, as a maximized card does: `setAside()` takes every bar away, the canvas button and the zoom chip too, and the top row moves the window no more, until the function it returns gives them back; the bell's line still rolls out from where the bell is. It is not the canvas's 隐藏边栏 and is kept nowhere, and `barInsets` stays as it was. Inject `barControls` for the bars' own items in a menu outside the bars, 「显示边栏 / 隐藏边栏」 and 「画布设计…」 named as the shell names them (`menuItems()`), and that page's name (`designName()`).

The canvas calls `canvasTone.provide(source)` with an observable project color that includes the current preview. The shell writes it on the document body as `--oa-canvas-tone`, without emitting `theme/change`: the line of light on the focused card and its edge are drawn in it. Buttons, checks and focus rings do not follow it; their blue is fixed in the theme tokens. A new source replaces the previous one. The default canvas color applies while the source has no color and after the current source is released.

Each canvas keeps its own bars: the canvas provides them with `barArrangement.provide(source)`, a `BarArrangementSource` of the shown canvas's `{ layout, isHidden }` (the canvas's own or the user's default; `layout` undefined for what the software comes with) with a separate `currentCanvas` identity observable, taking `setLayout(layout | undefined)` and `setHidden(isHidden)`; `openDesign` gives what 「画布设计…」 opens, and without it the menus leave the item out. The shell keeps no copy of its own; before a source is there it draws the bars the boot snapshot kept. The service also gives the layout the software comes with (`systemLayout`), and what any bars would take of the window (`insetsOf(arrangement)`), for the range of a canvas the window does not show.

A page of the settings can declare the slot `oa.shell.bar.editor` (`BAR_EDITOR_SLOT`), in which the shell draws the bar editor. The page gives a `source` (`BarEditorSource`: which bars are edited, and who takes the changes) and `parts` (the page's own heading, button and search field). The editor fills a flex column: over it a picture of the window with eight places, the two ends of each edge, that take an icon by dragging or by a click on the icon and a click on the place; under it every icon, the software's and the user's plugins, those on a bar faint and checked. Only that list scrolls.

Inject `toasts` to show the one bar at the bottom centre: `show({ kind: 'undo', text, ms, onUndo })` for an undo bar with a countdown ring, or `show({ kind: 'hint', icon, text, detail, ms })` for a one-line hint. A new bar replaces the shown one; the countdown stands still while the pointer is on the bar; the returned handle takes only its own bar away. Leave `ms` out and the bar stays until `dismiss()`, without a ring, as a hint that holds while the user picks something; `nudge()` shakes it once to catch the eye, or flashes its border with reduced motion.

Inject `confirm` to ask before something that cannot be undone: `ask({ title, confirmLabel, danger, anchor, align, ... })` resolves `true` on the confirm button and `false` on Cancel, Escape, a press outside or a newer question. The confirmation grows below `anchor` (above when it does not fit), lined up with its `start` or `end` edge. Both buttons are the same width. With `danger` (closing, deleting or losing something) the answer is in the danger color, neither button says a key and neither starts with the keyboard, so nothing is picked for the user; otherwise the answer is solid in the primary tone, says ↩ and has the keyboard, and Cancel says Esc. `isEven` is for what loses nothing but cannot be taken back, such as merging: both buttons look the same, neither has the keyboard, and ↩ does nothing. Its `items` list what is still unfinished, each with where it is, its state, what happens to it, and an optional `go` link that answers no and goes to it. A `titleIcon` goes before the title in the primary tone, unless `warning` puts the amber warning there. A `figure` the asker draws shows under the title, before the body: a picture of what the change does. The `body` is one paragraph, or several made of runs (`ConfirmParagraph`, `ConfirmTextPart`), the strong ones bold; `strongValues(template, values)` turns a translated template into a paragraph whose filled-in values are strong, so each language keeps its own word order. `lines` (`ConfirmLine`) go right under the body, each after a dot of its `color`: the canvas lists there the links a card's close breaks.

While the window is not connected to the backend (`ctx.hostStatus`), the bar buttons that need it are grey at 40%, deaf to clicks, and say why when pointed at: while starting, card kinds and every system button but settings. After a disconnection, only card kinds are disabled. A plugin's own button never greys. The canvas button's place holds a graphite square with a breathing grey bar until the canvas plugin draws its button. The 「⋯」 menu greys the same rows.

`./client/relative-time` tells how long ago a past moment was and whether it was today, without words; the Sessions panel and the notice center each word it. `./client/place-chooser` draws `PlaceChooser`, the one chooser of a place among the cards something is open in (the search panel's「已经开着」, the notice center's「去哪一张」): a head, the places grouped by canvas, an optional last row, the keys at the foot; its callers give every word, keep the keys and place it.

The web entry passes `new OpenAtelierBootScreen(container, { storage, session, isSourceReachable, reload })` from `./client/boot` to `AppWebEntry`. It waits from the window opening until the application is up, for the backend and the plugins alike: past 15 seconds it says how long, after 60 seconds the failed page offers 「重试」 and, in the desktop application (`desktopBackendRestart()` of `@openatelier/hosts/client/desktop-boot`), 「重启后台」; a failed boot is reported on it with 「重试」 too. 「重试」 waits again as the next attempt, counting anew, and, once `isSourceReachable` says the page's source answers, calls `reload`, so the whole boot starts over; an application that came up meanwhile is not reloaded; the attempt is kept in `session` across the reload and cleared at the hand-off. Handed off, it fades out over the mounted window.

## Understand the implementation

The frame projects the theme and the focused Session title. It provides the layout service, overlay and bottom slots without registering the original sidebars. The top row is always 40 high; a side bar (44 wide) or the bottom bar (40 high) is drawn only with a button on it. All four are laid out on one grid (`bar-grid.ts`): buttons 28 × 28 with 6 between any two, around the corners too, the side bars' in the columns 22 in from the window's edges and the top and bottom bar's in the rows 20 in; the picture in the bar editor lays its bars out by the same rules on a smaller grid. The bars have no fill: the frame writes how much of each edge they take (`--oa-bar-top` and so on) and the line cards under them are cut at, 4 past the buttons (`--oa-clip-top` and so on: 38 in from the top and the bottom, 40 in from a side), both 0 for an edge without a bar, for the canvas to cut its cards there with no fade, and raises the bar at the bottom centre above a bottom bar. The bar and the confirmation are drawn from two models the frame owns, so every plugin shows them the same way.

The user moves the buttons: dragging one past 4 pixels lifts it, the bars show where it would go in and the empty edges a dashed frame, letting go puts it there and Esc puts it back. A right click on a button moves it to one of the eight places or takes it off; on a button or on a bar's empty space it also opens 「画布设计…」. Each change is saved immediately. Restoring the default affects only the current canvas. The canvas button keeps its own place and its own menu. The layout is the canvas's: each canvas has its own, kept with it on the backend, the windows showing it share it, and a canvas without a layout of its own follows the user's default.

⇧⌘\\ (also the last item of both menus, and of the canvas's empty space) hides the bars: only the window buttons and the canvas button stay, and the edges give their room back to the canvas. The pointer at an edge brings nothing out; the same key or 「显示边栏」 shows them again. Hidden, the bars are still laid out but not drawn, so the bell's line still rolls out from where the bell is (`BAR_SHOWN_WHILE_HIDDEN_ATTRIBUTE`). Whether they are hidden is the canvas's too.

A bar too short for its buttons folds them into a 「⋯」 at its end, one at a time until the rest fit: the user's plugins in reverse bar order, then the software's card kinds in reverse grid order, then settings, sessions, search, minimap, notifications and zoom. With 10 or more in it the 「⋯」 is their number, as 「+14」. The bar editor's picture folds by the same rule (`BarMeasures`), so it folds what the window's bar does. The top row always keeps 120 pixels free for dragging the window. The 「⋯」 menu opens from the bar into the canvas, under the heading 「放不下的 5 个」: one row per folded button with its icon and key, and a faint last line saying a wider window (a taller one, for a side bar) brings them back; a wider or taller window brings the buttons back in their order, and the layout itself never changes.

The boot screen has no React, so after every drawing, and whenever a bar's buttons are drawn at another size, the frame keeps a snapshot on the device (`openatelier.shell.boot-snapshot`): the shown canvas's bars (where the buttons are, whether hidden), each bar button's width and icon as drawn, the icon serialized as SVG, the canvas button's width, the canvas square's and the warning icon, and the window's language. The boot screen draws each button and the canvas button's placeholder as wide as they were, so nothing on the bars moves when it hands off. It is written only when it changed, and never before the web fonts are in (`document.fonts.ready`): the bars are first drawn in the fallback font, narrower, and a snapshot kept then would leave the boot screen's parts narrower than the shell's; the boot screen parses each icon as SVG and keeps only the drawing elements and attributes, and a snapshot that does not read counts as none, which draws grey blocks in the system default's places.

## Model Experience

None, as the package only changes the browser presentation.

#### KV Cache effect

Prompt content and cache keys stay unchanged.

## Known Limitations and Deferred Work

- The canvas button and the bar buttons are supplied by separate plugins.

### Dev Note

The package is private and is not published.
