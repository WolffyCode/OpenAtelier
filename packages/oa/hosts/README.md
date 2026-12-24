---
description: "Host list and host identity for OpenAtelier."
kind: "package-reference"
---

# @openatelier/hosts

English | [中文](README.zh.md)

## Summary

This private plugin publishes the connected host and the window's link to it. `./types` holds the host id types shared by Host and browser programs, and `./client/contract` declares `ctx.hosts` and `ctx.hostStatus`.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## Use this package

This package owns the browser service `ctx.hosts` for the local host identity, the list of reachable hosts and what each tells of its computer. Its public types live in `./client/contract`.

Import `HostId` from `@openatelier/hosts/types` in Host code and from `./client/contract` in browser code. Inject `hosts` to read `ctx.hosts.local` and `ctx.hosts.list`.

Each host in the list has a name, an icon and a color, which `relabel(hostId, change)` changes for this device only, and a `way`: `local` for the desktop application's own Host, `page` for the one that served a web page, or the route to another computer (`direct`, `ssh`, `relay`). `describe(hostId)` tells its system, processor, memory, version and data folder. `diagnostics(hostId)` writes a text for whoever looks into a fault. Both take the host, so that a caller needs no change for more hosts; one without a link rejects with `OA_HOST_UNANSWERED`. `connectable` lists the kinds of route this window can connect over, and `sshNames` the names of the user's SSH configuration; both are empty.

Inject `hostStatus` for the window's link to a host: `ctx.hostStatus.local` from the moment the window starts, and `ctx.hostStatus.of(hostId)` per host. A link has a `status` (`starting`, `connected`, `reconnecting` or `failed`, with the time it began; a waiting one also says which automatic attempt comes next and when, `attempt` and `nextAt`, from the connection's retry source; a `failed` one also says whether it failed at start; a host reached over a route may add its latency, and why it failed), `reconnect()`, which tries again at once, and, in the desktop application only, `restart()`, which restarts the application with its backend. That restart is read in one place, `./client/desktop-boot` (`desktopBackendRestart()`), which the startup screen uses too.

## Understand the implementation

The Host requires an absolute `OA_DATA_ROOT`. On first use it saves a random UUID in `<OA_DATA_ROOT>/oa/host.json` under a file lock. It writes atomically and moves invalid files to `host.json.bak-<timestamp>` before replacement. Removing the file while the Host is stopped creates a new identity on the next start. The name is read at each start: the computer name of a Mac, elsewhere the network name, without `.local`. What the user changes is kept in the browser storage under `openatelier.hosts`.

`ctx.localHostIdentity.describe()` returns this identity to the connected browser over Typert. The Host also gets it as `ctx.oaHostSource`, once it has been read. The browser publishes one local entry after a successful reply and removes it on disposal. A failed read prevents activation.

`ctx.localHostComputer` answers windows about the computer, read once. Its diagnostics tell a warning or an error by plugin, code and place in the program. Messages are left out, because they can quote conversations, keys, addresses and the output of commands; so is the computer's name, which often is the user's.

The local link follows the connection's state. The connection never gives up and retries at most about every ten seconds, so `failed` is decided here: a start that has not got through in 60 seconds (`FAILED_AT_START_MS`), or a dropped link that has not come back in 2 minutes (`FAILED_AFTER_DROP_MS`). The link keeps retrying and becomes `connected` as soon as it gets through. A retry from `failed` starts the count again. A browser that reports itself offline counts as not connected, and the count goes on.

## Model Experience

None, as the host identity is not included in model requests.

#### KV Cache effect

Prompt content and cache keys stay unchanged.

## Known Limitations and Deferred Work

- Only the connected host is listed, and only its link is followed. No other computer can be connected to, and nothing reads the user's SSH configuration.
- The user's changes to a host stay in one browser profile, and another open window shows them after it is loaded again.

### Dev Note

The package is private and is not published.
