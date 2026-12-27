---
description: "Isolate the local Paseo supervisor."
kind: "package-reference"
---

# @openatelier/paseo-runtime

English | [中文](README.zh.md)

## Summary

The desktop Host shares one managed supervisor and leases the connected client to providers.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## Use this package

The desktop root and channel come from `OA_DATA_ROOT` and `OA_CHANNEL`, the installation ID from `ctx.oaHostSource`, and the deployment root from where this package is installed. The configuration can replace each of them. `providers` names the providers the private daemon enables, each with its settings as given, such as the environment of another endpoint and the models it offers. `additionalModels` adds models to the ones a provider reports, such as ones newer than this release. Every other provider stays off, and a reopen with other settings starts the daemon anew with them. Register the runtime before its provider. On disposal the plugin freezes and stops the runtime, then ends its activity registration with the stop result, so a confirmed stop tells the registry the runtime is destroyed. Release each lease when its subscriber leaves and discard it when its loss signal fires.

## Understand the implementation

The runtime checks storage ownership, marker permissions and the server entry files before use. `placeCommand(name, path)` puts a small script into `oa-bin/` of the private directory that starts the command from where it is; that directory comes first in the search path, so a new place needs no restart of the daemon. The private directory is claimed before anything is put there, as the daemon does not start in a directory of unknown origin. It forwards the command path, locale, temporary directory, home and proxy settings. Host credentials and preload options stay in the Host. The channel stores the policy under `paseo/` and the ownership journal in `oa/contract/paseo-instance.json`. The journal records the last supervisor identity and shutdown phase across restarts.

The daemon hands a conversation over only between two of its providers, and looks for a Session to archive where its provider keeps it. Paseo's own tools, which every agent gets as Paseo gives them by default, list its providers and start agents on them. So every connection is a provider of its own there (`setConnections`), with its name and its models, named with a hash of the place its Sessions are kept in and, where that is not its alone, of its id. A change is told to the daemon that runs, without disturbing a turn. The file holds no commands, and of a connection that is gone the daemon keeps the Sessions, forgets the command and offers nothing. Those ever added are kept in `oa/contract/paseo-stores.json`, also when their connection was removed, since the daemon does not list a Session whose provider it no longer has.

A daemon left by an earlier Host is taken over when its process is the one in the journal, and the journal then names it as this Host's. When it is that process but no client can use it, it is stopped and another one started: it is of another release, runs with other settings or another plugin, names no private channel, or lost the channel's socket. A process the journal does not name is neither used nor stopped. After a crash another program may get the daemon's PID, and Paseo goes by the PID alone, so the runtime also compares when the process started: one that started after the lock was written did not write it. That lock is cleared as abandoned, and the process is left alone. A daemon that starts while another one of the same home still holds the private channel comes up without one; it is stopped again and the health tells `leaving`. The next acquisition tries again.

The required supplier plugin ships in `plugin/` and is copied into the daemon's directory at each launch, because its compiler cannot read an application archive. A daemon whose copy is no longer the shipped one is replaced, since the plugin holds the keys of every connection. The Host gives it the environment of another connection, such as a relay's address and key. The plugin keeps them in memory. When an agent of that connection starts, it adds the environment. A connection with a command of its own is a provider of its own in the daemon, with all of that command (`storeSettings`), so the daemon starts it and asks it for its version itself. Before each start of Claude Code with MCP servers it asks once more, with the arguments the plugin adds behind `--version`. A Session made before that runs on the command the daemon found; for it the Host hands over the connection's command as well, which the plugin starts in its place with the daemon's arguments. Settings the Host hands over for Claude Code are made one with those the daemon passes, since the agent goes by the last `--settings` alone. A read of the history starts nothing, so nothing has to be handed over for it. The metadata of a Session that moved names a connection for each of the daemon's providers it went to (`oa.connection.<provider>`), and the plugin takes the one of the provider the Session is on. At import, before metadata exists, the reserved Session id in the labels identifies the prepared launch. Only imports use this label. If its launch has expired, the import fails. No key reaches a file. When a queued message moves a Session, nobody may be waiting for it any more, so for the start on the new provider the plugin always asks the Host for what that provider needs; a refusal of the Host ends the start at once with its reason (`refuse`). It treats in the same way what one Session brings: arguments for the agent's command, MCP servers and instructions. The Host hands it over again for each request that may start the agent, under the request's own id, and it holds until that request is over, which may open the Session more than once. Each handover belongs to the connection that made it: the Host first subscribes to `hold`, and when that subscription ends, because the connection dropped or the Host stopped, everything it handed over is dropped. Paseo 0.22.4 keeps a dropped connection's subscriptions for 90 seconds in case it comes back, so a handover also lapses 30 seconds after it was made, and the Host renews it every 10 seconds while the request goes on. A request that ends releases only its own handover, so a Session is started with the newest handover that still holds. The daemon also starts agents by itself: one that another agent creates with Paseo's tools, and one it tells that an agent it follows is done. For these the Host gives the plugin every connection with what a start on it takes (`connect`), as soon as the daemon is there and whenever a connection or a key changes; what it said last takes the place of all before. An agent another one creates goes by the provider it is created on, never by a label, and becomes a Session: the plugin puts a Session id, the connection and its place into its metadata. A connection the user turned off, or one without its key, is refused with the reason. For a Session that brings something, the plugin asks the Host over `hold` and waits for 10 seconds. A start for which nothing was handed over fails. It does not fall back to the user's account or go on without them. Arguments go through a shell that is replaced by the command, since the daemon would save its own options. The plugin is required, so the daemon does not run without it.

The client connects through the private channel Paseo names in its lock: a socket only the user can open, kept in the user's runtime directory beside those of any other Paseo daemon. Its name carries the hash of the home it serves. The runtime refuses a channel named for another home or open to others, records it in the journal, and after a crash removes only that socket and the one in its own home.

## Model Experience

None, as the runtime manages local processes without submitting prompts.

#### KV Cache effect

The checks do not change prompts or cache keys.

## Known Limitations and Deferred Work

- The first acquisition starts or reattaches to the private daemon. The runtime protects known discovery operations for 65 seconds after completion. A provider must report its first stable baseline after reattachment. Background refreshes without observable events cannot extend the window. A discovery that has not finished 65 seconds after it started is reported once as a Host warning. A pending shutdown blocks replacement. A daemon that was taken over while its stop was pending is stopped once nobody leases it, its protection ended and no agent works.
- A stop asked while a discovery is still protected returns pending for the refresh. The Host may leave: a detached process, `scripts/stop-later.mjs`, stops the daemon when the protection ends, unless another Host has taken it over by then. Any later stop by the same runtime reports unconfirmed, because recovery only reclaims a daemon whose lock is gone. A daemon an earlier Host left running is stopped in the same way by a Host that never opened a connection, once `claim()` told that the data directory is this Host's: a second Host started on the same directory by mistake must not stop the daemon the first one works with. A caller that must stop at once waits out the protection first.
- A stop asked while the daemon still starts ends the start. When the daemon has not gone by the deadline, the same process stops it later. This also covers a stop whose time is already up, and a daemon that was told to stop and is still there. Paseo kills a daemon that ignores the request 15 seconds after an ended start, which only happens while the Host still runs, so one that has not written its lock yet by then can stay.
- The desktop package ships only `worktree-include` among Paseo's built-ins. It copies matching ignored files into new trusted worktrees according to `.worktreeinclude`. At startup Paseo 0.22.4 logs `Failed to start built-in plugin` for each of the 20 omitted plugins and continues. Each entry names the omitted `pluginId` and its missing `paseo-plugin.json`. An error for `worktree-include` indicates a packaging or startup problem.
- A protected discovery is no work of the user's, so inspection reports idle and a quit goes through without a warning. An update asked within the protection is still refused, because it needs the daemon gone.
- A daemon that is replaced is stopped without waiting for a discovery it may still run, since no client can ask about one.

### Dev Note

Run `pnpm exec vitest run packages/oa/paseo-runtime/tests` on macOS.

Check the environment inside a shell tool as well as at startup. Codex restores `PASEO_AGENT_ID` from the daemon’s `-c shell_environment_policy.set.PASEO_AGENT_ID` argument even after the launcher unsets the variable.
