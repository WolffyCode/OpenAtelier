---
description: "The General page of the OpenAtelier settings."
kind: "package-reference"
---

# @openatelier/settings-general

English | [中文](README.zh.md)

## Summary

This private browser plugin fills the General page of the settings: the interface language, keeping the computer awake while tasks run, opening at login, and running on after the window closes.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="use-this-package"></a>
## Use this package

| Row | Kept by |
|---|---|
| Language | `locale.preference` of the [language service](../../client/locale/README.md); without one the interface follows the system |
| Keep the computer awake while tasks run | `keepAwake` of the [`oa-power`](../power/README.md) entry, on the computer of the Host |
| Open at login | the system's own list of login items |
| Keep running after the window closes | the desktop application's `desktop/settings.json` |

The last two need the desktop application, which exposes `window.dshDesktop.background`. Its type is `DesktopBackgroundBridge` of `@openatelier/settings-general/types`. A browser says that only the desktop application has them.

<a id="understand-the-implementation"></a>
## Understand the implementation

`GeneralModel` holds everything the page draws; `GeneralPage` draws its view with the parts of [`@openatelier/settings`](../settings/README.md). The language and the first switch change before the Host has stored them and change back when it does not take them; the page then offers to try again. The switches of the desktop application show what it answers.

While the Host is away the rows are inert and a notice says why.

<a id="model-experience"></a>
## Model Experience

None, as the package only changes the browser presentation.

#### KV Cache effect

Prompt content and cache keys stay unchanged.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- One package draws all four rows. Another plugin cannot add a row to the page.
- The search of the settings finds the page, not a single row.
- The rows of the desktop application speak of the menu bar on Windows too, where the icon is in the system tray.

<a id="dev-note"></a>
### Dev Note

The package is private and is not published.
