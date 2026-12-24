---
description: "The host switch and the Overview page of the OpenAtelier settings."
kind: "package-reference"
---

# @openatelier/settings-host

English | [中文](README.zh.md)

## Summary

This private browser plugin says which host the settings show, turns to another one, and fills the Overview page: the host's name, picture and color, its computer, its data folder, diagnostics and a restart. It also asks how to reach another computer.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="use-this-package"></a>
## Use this package

The plugin needs no configuration. It follows `ctx.hosts` and `ctx.hostStatus` of [`@openatelier/hosts`](../hosts/README.md) and works for any number of hosts. The desktop application shows the data folder in the file manager and can restart; a web page copies the path and offers no restart.

A page that asks before a restart imports from `./client/restart`: `followInterruptions(ctx)` follows the conversations at work and the terminals this window knows, `InterruptedList` draws them within the question, and `interruptedCopy` is its copy for the page's own dictionaries.

<a id="understand-the-implementation"></a>
## Understand the implementation

`HostRows` joins the host list with the link of each host; the switch and the page both draw it. The page starts anew for each host. While the window's own host is away its rows stay, dimmed; another host that is away shows only its top block and the reason its link gives.

What is typed for a new host lives in the state of `AddHostDialog` alone, so closing the box forgets it. `add-host-form.ts` checks it. The box says that it cannot connect for every kind of route missing from `ctx.hosts.connectable`. It is no HTML form, so that a browser does not offer to save the password.

<a id="model-experience"></a>
## Model Experience

None, as the package only changes the browser presentation.

#### KV Cache effect

Prompt content and cache keys stay unchanged.

<a id="known-limitations-and-deferred-work"></a>
## Known Limitations and Deferred Work

- No other computer can be connected to. Connecting, checking a pairing link, changing or removing a host, and different versions at the two ends have no interface yet.
- The names of the SSH configuration are offered only once `ctx.hosts.sshNames` has any.
- Terminals on canvases not shown since the window opened are not listed before a restart, nor is background work without a conversation.
- The button that shows the data folder says Finder on every system.

<a id="dev-note"></a>
### Dev Note

The package is private and is not published.
