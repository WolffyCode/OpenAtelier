---
description: "Window shell of the OpenAtelier canvas."
kind: "package-reference"
---

# @openatelier/shell

English | [中文](README.zh.md)

## Summary

This private browser plugin occupies `root` and declares the stage and island slots. `./client/contract` holds the slot names and the island item order.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## Use this package

Register the canvas in `oa.shell.stage` and island items in `oa.shell.island.item` with an `order` from `ISLAND_ORDER`.

Inject `toasts` to show the one bar at the bottom centre: `show({ kind: 'undo', text, ms, onUndo })` for an undo bar with a countdown ring, or `show({ kind: 'hint', icon, text, detail, ms })` for a one-line hint. A new bar replaces the shown one; the countdown stands still while the pointer is on the bar; the returned handle takes only its own bar away. Leave `ms` out and the bar stays until `dismiss()`, without a ring, as a hint that holds while the user picks something; `nudge()` shakes it once to catch the eye, or flashes its border with reduced motion.

Inject `confirm` to ask before something that cannot be undone: `ask({ title, confirmLabel, danger, anchor, align, ... })` resolves `true` on the confirm button and `false` on Cancel, Escape, a press outside or a newer question. The confirmation grows below `anchor` (above when it does not fit), lined up with its `start` or `end` edge, and keeps the keyboard on Cancel at first.

## Understand the implementation

The frame projects the theme and the focused Session title. It provides the layout service, overlay and bottom slots without registering the original sidebars. The bar and the confirmation are drawn from two models the frame owns, so every plugin shows them the same way.

## Model Experience

None, as the package only changes the browser presentation.

#### KV Cache effect

Prompt content and cache keys stay unchanged.

## Known Limitations and Deferred Work

- The canvas and island entries are supplied by separate plugins.

### Dev Note

The package is private and is not published.
