---
description: "The Appearance page of the OpenAtelier settings: the interface theme, fonts and sizes, and how code is drawn."
kind: "package-reference"
---

# @openatelier/settings-appearance

English | [中文](README.zh.md)

## Summary

This private browser plugin fills the Appearance page of the settings. The page sets the public values that every component follows unless it has its own: the interface's theme, font and size, the text size, and the theme, font, size, line numbers and wrapping of code.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="use-this-package"></a>
## Use this package

Open the page with `ctx.settingsPanel.open(SETTINGS_PAGES.appearance)`; the anchor of a row that a component can set for itself is the item's name, such as `codeFontSize`. A component registered at `ctx.appearance` that set an item itself is named under that row, and its name leads to the same row of the component's own page. The page needs nothing from the component for this.

<a id="understand-the-implementation"></a>
## Understand the implementation

The page reads the `useTheme` snapshot and writes through `ctx.theme`. A value applies at once; if it is not saved, the stored one comes back and the page offers to try again. The two samples at the end are the code block and the diff of conversations, so they change with every setting. The rows that pick a font come from the Factory `oa.settings.font` of `@openatelier/settings`.

<a id="model-experience"></a>
## Model Experience

None, as the package only changes the browser presentation.

#### KV Cache effect

Prompt content and cache keys stay unchanged.

<a id="known-limitations-and-deferred-work"></a>
## Known Limitations and Deferred Work

- The deployment offers only the dark interface theme; the other two are listed and cannot be picked.
- The interface size moves the text of buttons, lists and menus. The cards inside a conversation and the pages a browser tab shows for a failed load keep their sizes.
- The output of a command keeps wrapping until the reader switches it; the wrapping setting is for code, files and changes.

<a id="dev-note"></a>
### Dev Note

The package is private and is not published.
