---
description: "The Shortcuts page of the OpenAtelier settings: every shortcut, and changing them."
kind: "package-reference"
---

# @openatelier/settings-shortcuts

English | [中文](README.zh.md)

## Summary

This private browser plugin fills the Shortcuts page of the settings. It lists every command of the shortcut service in groups, finds one by name or by its keys, and records a new combination for it.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="use-this-package"></a>
## Use this package

Mod+/ (`shortcuts.open`) opens the settings on the page. A command appears on it once it is registered with `ctx.shortcuts`; its `place` names the group (`canvas`, `card`, `chat`, `files`) and the order in it. Commands without a place are listed under "Other". Fixed keys and mouse gestures come from `registerFixed` and cannot be changed; a gesture gives its `motion` and no bindings.

A click on the keys of a row records: the next combination is saved at once, Backspace leaves the command without a key, and Escape or a press elsewhere stops. A command has one combination. When another command has it, the page asks: taking it leaves that command without a key, in the same write.

The page refuses combinations without Command, Control or Option, those the system and text fields use (`reserved-keys.ts`), those of fixed actions, and in a browser those the browser keeps.

<a id="understand-the-implementation"></a>
## Understand the implementation

`ShortcutsModel` holds everything the page draws and every rule about combinations; `ShortcutsPage` draws its view and hands it every key before the rest of the window. While it waits for keys, `ctx.shortcuts.recording(true)` keeps the desktop's menu keys away. What the user changed is kept by the shortcut service on this computer.

<a id="model-experience"></a>
## Model Experience

None, as the package only changes the browser presentation.

#### KV Cache effect

Prompt content and cache keys stay unchanged.

<a id="known-limitations-and-deferred-work"></a>
## Known Limitations and Deferred Work

- Preferences that cannot be read are repaired outside the application. On the desktop the page opens the file; a browser keeps them in `localStorage` under `dsh.keybindings.v1`, which the page cannot open.
- A plugin's commands join one of the groups above or "Other"; a plugin cannot add a group.
- The search of the settings finds the page, not a single shortcut.

<a id="dev-note"></a>
### Dev Note

The package is private and is not published.
